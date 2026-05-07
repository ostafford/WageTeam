from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from wage_team.break_split import break_paid_segments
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


def _bump_unmapped_employee(
    agg: dict[str, tuple[int, int]],
    connecteam_user_id: str,
    row_number: int,
) -> None:
    if connecteam_user_id not in agg:
        agg[connecteam_user_id] = (1, row_number)
    else:
        count, first = agg[connecteam_user_id]
        agg[connecteam_user_id] = (count + 1, first)


def _bump_unmapped_department(
    agg: dict[tuple[str, str], tuple[int, int]],
    job: str,
    location: str,
    row_number: int,
) -> None:
    key = (job, location)
    if key not in agg:
        agg[key] = (1, row_number)
    else:
        count, first = agg[key]
        agg[key] = (count + 1, first)


def _format_unmapped_employee_summary(connecteam_user_id: str, count: int, first_row: int) -> str:
    rows_word = "row" if count == 1 else "rows"
    return (
        f"Unmapped Connecteam user id {connecteam_user_id!r}: {count} {rows_word}, "
        f"first at Row {first_row} (add to mappings/employees.csv)"
    )


def _format_unmapped_department_summary(job: str, location: str, count: int, first_row: int) -> str:
    rows_word = "row" if count == 1 else "rows"
    return (
        f"Unmapped department for job={job!r} location={location!r}: {count} {rows_word}, "
        f"first at Row {first_row} (add key to mappings/departments.csv)"
    )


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
    break_paid_split: str = "midpoint",
    column_map: dict[str, str] | None = None,
) -> str:
    dept_path, emp_path = _mapping_paths(mappings_dir)
    for p in (dept_path, emp_path, input_csv):
        _ensure_file_size_cap(p, max_bytes_per_file)
    departments = load_departments(dept_path)
    employees = load_employees(emp_path)
    rows = iter_source_rows(input_csv, max_data_rows=max_data_rows, column_map=column_map)

    work: dict[str, dict] = {}
    errors: list[str] = []
    unmapped_employees: dict[str, tuple[int, int]] = {}
    unmapped_departments: dict[tuple[str, str], tuple[int, int]] = {}

    for row in rows:
        try:
            _validate_row(row, employees, departments)
            em = employees[row.connecteam_user_id]
            dept = resolve_department(row.job, row.location, departments)
            assert dept is not None

            start_dt, end_dt = shift_start_end(row.shift_date, row.start_time, row.end_time)
            segment_bounds = break_paid_segments(
                start_dt,
                end_dt,
                row.break_minutes,
                row_number=row.row_number,
                paid_split=break_paid_split,
            )
        except UnmappedEmployeeError as e:
            _bump_unmapped_employee(unmapped_employees, e.connecteam_user_id, e.row_number)
            continue
        except UnmappedDepartmentError as e:
            _bump_unmapped_department(unmapped_departments, e.job, e.location, e.row_number)
            continue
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

    if unmapped_employees or unmapped_departments or errors:
        emp_lines = [
            _format_unmapped_employee_summary(uid, count, first_row)
            for uid, (count, first_row) in sorted(
                unmapped_employees.items(),
                key=lambda kv: kv[0],
            )
        ]
        dept_lines = [
            _format_unmapped_department_summary(job, loc, count, first_row)
            for (job, loc), (count, first_row) in sorted(
                unmapped_departments.items(),
                key=lambda kv: (kv[0][0], kv[0][1]),
            )
        ]
        all_lines = [*emp_lines, *dept_lines, *errors]
        raise ConversionError("Conversion failed:\n" + "\n".join(all_lines))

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
