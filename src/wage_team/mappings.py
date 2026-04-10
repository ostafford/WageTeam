from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

from wage_team.errors import ConversionError


@dataclass(frozen=True)
class EmployeeMapping:
    time_card_no: str
    employee_name_expected: str | None


def load_departments(path: Path) -> dict[str, str]:
    """key (trimmed) -> department_id string."""
    text = path.read_text(encoding="utf-8-sig").replace("\x00", "")
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        raise ConversionError(f"{path}: empty or missing header")
    fields = {h.strip().lower(): h for h in reader.fieldnames if h}
    if "key" not in fields or "department_id" not in fields:
        raise ConversionError(f"{path}: require columns key, department_id; got {reader.fieldnames}")
    out: dict[str, str] = {}
    for row in reader:
        key = (row.get(fields["key"]) or "").strip()
        dept = (row.get(fields["department_id"]) or "").strip()
        if not key:
            continue
        if key not in out:
            out[key] = dept
    return out


def load_employees(path: Path) -> dict[str, EmployeeMapping]:
    """connecteam_user_id -> mapping."""
    text = path.read_text(encoding="utf-8-sig").replace("\x00", "")
    reader = csv.DictReader(text.splitlines())
    if not reader.fieldnames:
        raise ConversionError(f"{path}: empty or missing header")
    fn = {h.strip().lower(): h for h in reader.fieldnames if h}
    required = ("connecteam_user_id", "time_card_no")
    for r in required:
        if r not in fn:
            raise ConversionError(f"{path}: require columns {required}; got {reader.fieldnames}")
    out: dict[str, EmployeeMapping] = {}
    for row in reader:
        uid = (row.get(fn["connecteam_user_id"]) or "").strip()
        tcn = (row.get(fn["time_card_no"]) or "").strip()
        if not uid:
            continue
        name_col = fn.get("employee_name")
        expected = (row.get(name_col) or "").strip() if name_col else ""
        if uid not in out:
            out[uid] = EmployeeMapping(
                time_card_no=tcn,
                employee_name_expected=expected or None,
            )
    return out


def resolve_department(job: str, location: str, departments: dict[str, str]) -> str | None:
    """Job first, then Location; both stripped."""
    j = job.strip()
    if j and j in departments:
        return departments[j]
    loc = location.strip()
    if loc and loc in departments:
        return departments[loc]
    return None
