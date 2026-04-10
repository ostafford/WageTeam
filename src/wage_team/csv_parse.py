from __future__ import annotations

import csv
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
    "shift_date": ("date", "shift date", "work date", "day"),
    "start_time": ("start time", "start", "clock in", "clock-in", "time in"),
    "end_time": (
        "end time",
        "end",
        "finish",
        "clock out",
        "clock-out",
        "time out",
    ),
    "break_minutes": (
        "total break time",
        "break",
        "break (minutes)",
        "break minutes",
        "meal break",
    ),
    "job": ("job", "job name", "role", "position"),
    "location": ("location", "site", "work site"),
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


def parse_date(value: str, *, row_number: int) -> date:
    v = value.strip()
    if not v:
        raise RowParseError(row_number, "empty date")
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%m/%d/%Y"):
        try:
            return datetime.strptime(v, fmt).date()
        except ValueError:
            continue
    raise RowParseError(row_number, f"unrecognized date format: {value!r}")


def parse_time(value: str, *, row_number: int) -> time:
    v = value.strip()
    if not v:
        raise RowParseError(row_number, "empty time")
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(v, fmt).time()
        except ValueError:
            continue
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


def iter_source_rows(path: Path, *, max_data_rows: int | None = None) -> list[SourceRow]:
    text = path.read_text(encoding="utf-8-sig").replace("\x00", "")
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        raise RowParseError(1, "CSV has no header row")

    header_map = _build_header_map(reader.fieldnames)
    required = (
        "user_id",
        "employee_name",
        "shift_date",
        "start_time",
        "end_time",
    )
    missing = [f for f in required if f not in header_map]
    if missing:
        raise RowParseError(
            1,
            "missing required columns (after alias map): "
            + ", ".join(missing)
            + f"; found headers: {list(reader.fieldnames)}",
        )

    rows: list[SourceRow] = []
    for i, raw in enumerate(reader, start=2):
        def cell(field: str) -> str:
            col = header_map[field]
            return (raw.get(col) or "").strip()

        uid = cell("user_id")
        name = cell("employee_name")
        if not uid:
            raise RowParseError(i, "missing user id")
        if not name:
            raise RowParseError(i, "missing employee name")

        d = parse_date(cell("shift_date"), row_number=i)
        st = parse_time(cell("start_time"), row_number=i)
        et = parse_time(cell("end_time"), row_number=i)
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
    if max_data_rows is not None and len(rows) > max_data_rows:
        raise RowParseError(
            1,
            f"CSV has {len(rows)} data rows; exceeds limit ({max_data_rows})",
        )
    return rows
