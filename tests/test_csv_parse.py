"""Tests for Connecteam timesheet CSV row parsing (skip rules, merged dates)."""

from pathlib import Path

import pytest

from wage_team.csv_parse import iter_source_rows, parse_time
from wage_team.errors import RowParseError


def test_skips_row_with_name_but_no_date_or_times(tmp_path: Path) -> None:
    """Subtitle / junk lines with text in name column must not require a date."""
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,\n"
        "999,Report subtitle,,,,,,\n"
        "614,Akira Kotagama,2026-01-02,09:00,10:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    rows = iter_source_rows(csv)
    assert len(rows) == 2
    assert rows[0].shift_date.isoformat() == "2026-01-01"
    assert rows[1].shift_date.isoformat() == "2026-01-02"


def test_forward_fills_date_when_blank_but_times_present(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-01-01,09:00,12:00,0,Public Bar,\n"
        "614,Akira Kotagama,,14:00,17:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    rows = iter_source_rows(csv)
    assert len(rows) == 2
    assert rows[0].shift_date.isoformat() == "2026-01-01"
    assert rows[1].shift_date.isoformat() == "2026-01-01"
    assert rows[1].start_time.hour == 14


def test_empty_date_first_data_row_with_times_errors(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,,09:00,10:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    with pytest.raises(RowParseError) as ei:
        iter_source_rows(csv)
    assert "no previous row to inherit" in str(ei.value)


def test_parse_time_accepts_12h_am_pm() -> None:
    assert parse_time("06:00 AM", row_number=1).hour == 6
    assert parse_time("06:00 PM", row_number=1).hour == 18
    assert parse_time("12:00 AM", row_number=1).hour == 0
    assert parse_time("12:00 PM", row_number=1).hour == 12
    t = parse_time("12:30:45 PM", row_number=1)
    assert t.hour == 12 and t.minute == 30 and t.second == 45


def test_parses_12h_times_in_csv_row(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-01-01,06:00 AM,02:00 PM,0,Public Bar,\n",
        encoding="utf-8",
    )
    rows = iter_source_rows(csv)
    assert len(rows) == 1
    assert rows[0].start_time.hour == 6
    assert rows[0].end_time.hour == 14


def test_parses_js_style_datetime_in_date_column(tmp_path: Path) -> None:
    js_date = (
        "Sun Apr 12 2026 10:00:00 GMT+1000 (Australian Eastern Standard Time)"
    )
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        f"614,Akira Kotagama,{js_date},09:00,10:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    rows = iter_source_rows(csv)
    assert len(rows) == 1
    assert rows[0].shift_date.isoformat() == "2026-04-12"


def test_column_map_non_aliased_location_header(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Site Name\n"
        "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,Downtown\n",
        encoding="utf-8",
    )
    rows = iter_source_rows(csv, column_map={"location": "Site Name"})
    assert len(rows) == 1
    assert rows[0].location == "Downtown"


def test_empty_date_partial_times_errors(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-01-01,09:00,10:00,0,Public Bar,\n"
        "614,Akira Kotagama,,09:00,,0,Public Bar,\n",
        encoding="utf-8",
    )
    with pytest.raises(RowParseError) as ei:
        iter_source_rows(csv)
    assert "empty date" in str(ei.value).lower()
