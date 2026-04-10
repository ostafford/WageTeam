from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from wage_team.break_split import midpoint_break_segments
from wage_team.csv_parse import SourceRow, iter_source_rows
from wage_team.datetime_utils import shift_start_end
from wage_team.errors import (
    ConversionError,
    EmployeeNameMismatchError,
    RowParseError,
    UnmappedDepartmentError,
    UnmappedEmployeeError,
)
from wage_team.mappings import (
    EmployeeMapping,
    load_departments,
    load_employees,
    resolve_department,
)
from wage_team.xml_build import EmployeeCard, Segment, ShiftDay, build_timecards_tree, tree_to_string


def _ensure_file_size_cap(path: Path, max_bytes: int | None) -> None:
    if max_bytes is None:
        return
    try:
        size = path.stat().st_size
    except OSError as e:
        raise ConversionError(f"Cannot read size of {path}: {e}") from e
    if size > max_bytes:
        raise ConversionError(
            f"{path}: file is {size} bytes; exceeds --max-bytes-per-file ({max_bytes})",
        )


def _mapping_paths(mappings_dir: Path) -> tuple[Path, Path]:
    dept = mappings_dir / "departments.csv"
    emp = mappings_dir / "employees.csv"
    missing = [p for p in (dept, emp) if not p.is_file()]
    if missing:
        names = ", ".join(str(p) for p in missing)
        raise ConversionError(f"Missing mapping file(s): {names}")
    return dept, emp


def _validate_row(
    row: SourceRow,
    employees: dict[str, EmployeeMapping],
    departments: dict[str, str],
) -> None:
    if row.connecteam_user_id not in employees:
        raise UnmappedEmployeeError(row.row_number, row.connecteam_user_id)
    em = employees[row.connecteam_user_id]
    if em.employee_name_expected and em.employee_name_expected != row.employee_name.strip():
        raise EmployeeNameMismatchError(
            row.row_number, em.employee_name_expected, row.employee_name.strip()
        )
    dept = resolve_department(row.job, row.location, departments)
    if dept is None:
        raise UnmappedDepartmentError(row.row_number, row.job, row.location)


def convert_file(
    input_csv: Path,
    mappings_dir: Path,
    *,
    max_bytes_per_file: int | None = None,
    max_data_rows: int | None = None,
) -> str:
    dept_path, emp_path = _mapping_paths(mappings_dir)
    for p in (dept_path, emp_path, input_csv):
        _ensure_file_size_cap(p, max_bytes_per_file)
    departments = load_departments(dept_path)
    employees = load_employees(emp_path)
    rows = iter_source_rows(input_csv, max_data_rows=max_data_rows)

    work: dict[str, dict] = {}
    errors: list[str] = []

    for row in rows:
        try:
            _validate_row(row, employees, departments)
            em = employees[row.connecteam_user_id]
            dept = resolve_department(row.job, row.location, departments)
            assert dept is not None

            start_dt, end_dt = shift_start_end(row.shift_date, row.start_time, row.end_time)
            segment_bounds = midpoint_break_segments(
                start_dt,
                end_dt,
                row.break_minutes,
                row_number=row.row_number,
            )
        except (ConversionError, RowParseError) as e:
            errors.append(str(e))
            continue

        uid = row.connecteam_user_id
        if uid not in work:
            work[uid] = {
                "employee_name": row.employee_name.strip(),
                "time_card_no": em.time_card_no,
                "days": defaultdict(list),
            }
        day_map = work[uid]["days"]
        for s, e in segment_bounds:
            day_map[row.shift_date].append(Segment(start=s, finish=e, department_id=dept))

    if errors:
        raise ConversionError("Conversion failed:\n" + "\n".join(errors))

    cards: list[EmployeeCard] = []
    for data in work.values():
        days: list[ShiftDay] = []
        for d in sorted(data["days"].keys()):
            segs: list[Segment] = data["days"][d]
            segs_sorted = sorted(segs, key=lambda s: s.start)
            days.append(ShiftDay(shift_date=d, segments=segs_sorted))
        cards.append(
            EmployeeCard(
                time_card_no=str(data["time_card_no"]),
                employee_name=data["employee_name"],
                shift_days=days,
            )
        )

    root = build_timecards_tree(cards)
    return tree_to_string(root)
