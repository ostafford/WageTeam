from __future__ import annotations

import csv
import re
from dataclasses import dataclass
from datetime import date, datetime, time
from pathlib import Path
from typing import Iterable

from wage_team.errors import RowParseError

# Logical field -> accepted normalized header labels (see mappings/README.md).
COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "user_id": (
        "user id",
        "userid",
        "employee number",
        "employee id",
        "employee no",
        "employee #",
    ),
    "employee_name": ("employee name", "employee", "name", "staff name"),
    "first_name": ("first name",),
    "last_name": ("last name",),
    "shift_date": ("start date", "date", "shift date", "work date", "day"),
    "start_time": ("start time", "start", "clock in", "clock-in", "time in", "in"),
    "end_time": (
        "end time",
        "end",
        "finish",
        "clock out",
        "clock-out",
        "time out",
        "out",
    ),
    "break_minutes": (
        "total break time",
        "break",
        "break (minutes)",
        "break minutes",
        "meal break",
    ),
    "job": ("title", "job", "job name", "role", "position"),
    "location": ("location", "site", "work site", "start - location"),
}


def _normalize_header(h: str) -> str:
    return " ".join(h.strip().lower().split())


def _build_header_map(fieldnames: Iterable[str]) -> dict[str, str]:
    """Map canonical field name -> original CSV column name."""
    inv: dict[str, str] = {}
    for raw in fieldnames:
        if raw is None:
            continue
        n = _normalize_header(raw)
        inv[n] = raw

    result: dict[str, str] = {}
    for canonical, aliases in COLUMN_ALIASES.items():
        for alias in aliases:
            if alias in inv:
                result[canonical] = inv[alias]
                break
    return result


def _merge_header_map(
    fieldnames: Iterable[str],
    *,
    column_map: dict[str, str] | None,
) -> dict[str, str]:
    """Alias-based map with optional JSON overrides (canonical key -> exact header cell)."""
    fn_list = [str(f) for f in fieldnames if f is not None and str(f).strip()]
    fname_set = set(fn_list)
    auto = _build_header_map(fn_list)
    if not column_map:
        return auto
    out = dict(auto)
    for k_raw, v_raw in column_map.items():
        k = str(k_raw).strip()
        v = str(v_raw).strip()
        if not k or not v:
            continue
        if v not in fname_set:
            raise RowParseError(
                1,
                "column_map: header "
                + repr(v)
                + " for field "
                + repr(k)
                + " not in file headers "
                + repr(fn_list),
            )
        out[k] = v
    return out


def _has_composite_name_columns(header_map: dict[str, str]) -> bool:
    return "first_name" in header_map and "last_name" in header_map


def _is_skippable_non_data_row_all_core_empty(raw: dict[str, str], header_map: dict[str, str]) -> bool:
    """Date and both clock times blank — skip regardless of name or user id."""

    def g(field: str) -> str:
        col = header_map.get(field)
        if not col:
            return ""
        return (raw.get(col) or "").strip()

    return not g("shift_date") and not g("start_time") and not g("end_time")


def _is_blank_spacer_data_row(
    raw: dict[str, str],
    header_map: dict[str, str],
    *,
    use_surrogate_user_id: bool,
) -> bool:
    def g(field: str) -> str:
        col = header_map.get(field)
        if not col:
            return ""
        return (raw.get(col) or "").strip()

    if g("shift_date") or g("start_time") or g("end_time"):
        return False
    if "employee_name" in header_map:
        name = g("employee_name")
    elif _has_composite_name_columns(header_map):
        name = " ".join(p for p in (g("first_name"), g("last_name")) if p).strip()
    else:
        return False
    if name:
        return False
    if not use_surrogate_user_id and g("user_id"):
        return False
    return True


def _resolve_employee_name(
    raw: dict[str, str],
    header_map: dict[str, str],
    *,
    row_number: int,
) -> str:
    def cell(field: str) -> str:
        col = header_map[field]
        return (raw.get(col) or "").strip()

    if "employee_name" in header_map:
        return cell("employee_name")
    if _has_composite_name_columns(header_map):
        parts = [cell("first_name"), cell("last_name")]
        return " ".join(p for p in parts if p).strip()
    raise RowParseError(row_number, "missing employee name source columns")


def parse_date(value: str, *, row_number: int) -> date:
    v = value.strip()
    if not v:
        raise RowParseError(row_number, "empty date")
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%m/%d/%Y"):
        try:
            return datetime.strptime(v, fmt).date()
        except ValueError:
            continue
    m = re.match(r"^([A-Za-z]{3})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\b", v)
    if m:
        try:
            return datetime.strptime(m.group(0), "%a %b %d %Y").date()
        except ValueError:
            pass
    raise RowParseError(row_number, f"unrecognized date format: {value!r}")


def _try_parse_12h_clock(v: str) -> time | None:
    """Parse spreadsheet-style 12-hour times (e.g. 06:00 AM). Locale-independent."""
    m = re.match(
        r"^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])\s*$",
        v,
        re.IGNORECASE,
    )
    if not m:
        return None
    h12, min_s, sec_s, ap_raw = m.group(1), m.group(2), m.group(3), m.group(4)
    h12_i = int(h12)
    min_i = int(min_s)
    sec_i = int(sec_s) if sec_s else 0
    if not (1 <= h12_i <= 12 and 0 <= min_i <= 59 and 0 <= sec_i <= 59):
        return None
    ap = ap_raw.upper()
    if ap == "AM":
        hour = 0 if h12_i == 12 else h12_i
    elif ap == "PM":
        hour = 12 if h12_i == 12 else h12_i + 12
    else:
        return None
    return time(hour=hour, minute=min_i, second=sec_i)


def parse_time(value: str, *, row_number: int) -> time:
    v = value.strip()
    if not v:
        raise RowParseError(row_number, "empty time")
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(v, fmt).time()
        except ValueError:
            continue
    t12 = _try_parse_12h_clock(v)
    if t12 is not None:
        return t12
    raise RowParseError(row_number, f"unrecognized time format: {value!r}")


def parse_break_minutes(value: str, *, row_number: int) -> int:
    v = value.strip()
    if v == "":
        return 0
    try:
        n = float(v)
    except ValueError as e:
        raise RowParseError(row_number, f"invalid break minutes: {value!r}") from e
    if n < 0:
        raise RowParseError(row_number, f"negative break minutes: {value!r}")
    return int(round(n))


@dataclass(frozen=True)
class SourceRow:
    """One logical row from the Connecteam export."""

    row_number: int
    connecteam_user_id: str
    employee_name: str
    shift_date: date
    start_time: time
    end_time: time
    break_minutes: int
    job: str
    location: str


def iter_source_rows(
    path: Path,
    *,
    max_data_rows: int | None = None,
    column_map: dict[str, str] | None = None,
) -> list[SourceRow]:
    text = path.read_text(encoding="utf-8-sig").replace("\x00", "")
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        raise RowParseError(1, "CSV has no header row")

    header_map = _merge_header_map(reader.fieldnames, column_map=column_map)
    has_name = "employee_name" in header_map or _has_composite_name_columns(header_map)
    missing = [f for f in ("shift_date", "start_time", "end_time") if f not in header_map]
    if not has_name:
        missing.append("employee_name (or First name + Last name)")
    if missing:
        raise RowParseError(
            1,
            "missing required columns (after alias map): "
            + ", ".join(missing)
            + f"; found headers: {list(reader.fieldnames)}",
        )

    use_surrogate_user_id = "user_id" not in header_map

    rows: list[SourceRow] = []
    last_resolved_shift_date: date | None = None
    for i, raw in enumerate(reader, start=2):
        def cell(field: str) -> str:
            col = header_map[field]
            return (raw.get(col) or "").strip()

        if _is_skippable_non_data_row_all_core_empty(raw, header_map):
            continue

        if _is_blank_spacer_data_row(raw, header_map, use_surrogate_user_id=use_surrogate_user_id):
            continue

        name = _resolve_employee_name(raw, header_map, row_number=i)
        if use_surrogate_user_id:
            uid = name
        else:
            uid = cell("user_id")
        if not uid:
            raise RowParseError(i, "missing user id")
        if not name:
            raise RowParseError(i, "missing employee name")

        date_raw = cell("shift_date")
        start_raw = cell("start_time")
        end_raw = cell("end_time")
        if date_raw:
            d = parse_date(date_raw, row_number=i)
        else:
            if not start_raw or not end_raw:
                raise RowParseError(i, "empty date")
            if last_resolved_shift_date is None:
                raise RowParseError(
                    i,
                    "empty date with no previous row to inherit from (merged dates must follow a row with an explicit date)",
                )
            d = last_resolved_shift_date
        st = parse_time(start_raw, row_number=i)
        et = parse_time(end_raw, row_number=i)
        br = parse_break_minutes(cell("break_minutes"), row_number=i) if "break_minutes" in header_map else 0
        job = cell("job") if "job" in header_map else ""
        loc = cell("location") if "location" in header_map else ""

        rows.append(
            SourceRow(
                row_number=i,
                connecteam_user_id=uid,
                employee_name=name,
                shift_date=d,
                start_time=st,
                end_time=et,
                break_minutes=br,
                job=job,
                location=loc,
            )
        )
        last_resolved_shift_date = d
    if max_data_rows is not None and len(rows) > max_data_rows:
        raise RowParseError(
            1,
            f"CSV has {len(rows)} data rows; exceeds limit ({max_data_rows})",
        )
    return rows
