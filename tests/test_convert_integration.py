from pathlib import Path

import xml.etree.ElementTree as ET

import pytest

from wage_team.convert import convert_file
from wage_team.errors import ConversionError

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _parse(xml: str) -> ET.Element:
    return ET.fromstring(xml)


def test_pay_week_sample_golden_structure() -> None:
    xml = convert_file(
        FIXTURES / "pay_week_sample.csv",
        FIXTURES / "mappings",
    )
    root = _parse(xml)
    assert root.tag == "TimeCards"
    assert root.get("Version") == "2.3"
    cards = root.findall("TimeCard")
    assert len(cards) == 2

    # Sorted by TimeCardNo: 614 then 1001
    assert cards[0].findtext("TimeCardNo") == "614"
    assert cards[0].findtext("EmployeeName") == "Akira Kotagama"
    assert cards[1].findtext("TimeCardNo") == "1001"

    akira_shifts = cards[0].findall("Shift")
    assert len(akira_shifts) == 2
    mar19 = akira_shifts[0]
    hours_mar19 = mar19.findall("ShiftHours")
    assert len(hours_mar19) == 2
    assert hours_mar19[0].findtext("StartTime") == "2026-03-19T21:00:00"
    assert hours_mar19[0].findtext("FinishTime") == "2026-03-19T22:52:30"
    assert hours_mar19[1].findtext("StartTime") == "2026-03-19T23:22:30"
    assert hours_mar19[1].findtext("FinishTime") == "2026-03-20T01:15:00"
    assert hours_mar19[0].findtext("Department") == "11"
    assert hours_mar19[0].findtext("Job") == ""

    mar20 = akira_shifts[1]
    h20 = mar20.findall("ShiftHours")
    assert len(h20) == 1
    assert h20[0].findtext("StartTime") == "2026-03-20T09:00:00"
    assert h20[0].findtext("FinishTime") == "2026-03-20T12:00:00"

    assert cards[0].findtext("TotalHours") == "6.75"

    jane_shifts = cards[1].findall("Shift")
    assert len(jane_shifts) == 1
    jh = jane_shifts[0].findall("ShiftHours")
    assert len(jh) == 2
    assert jh[0].findtext("StartTime") == "2026-03-18T09:00:00"
    assert jh[1].findtext("StartTime") == "2026-03-18T17:00:00"
    assert cards[1].findtext("TotalHours") == "8"


def test_output_matches_golden_xml_file() -> None:
    expected = (FIXTURES / "expected_pay_week.xml").read_text(encoding="utf-8")
    actual = convert_file(
        FIXTURES / "pay_week_sample.csv",
        FIXTURES / "mappings",
    )
    assert actual == expected


def test_convert_skips_blank_spacer_row(tmp_path: Path) -> None:
    """All-empty data rows (common in spreadsheet exports) must not fail parsing."""
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-03-19,21:00,01:15,30,Public Bar,\n"
        ",,,,,,,\n"
        "614,Akira Kotagama,2026-03-20,09:00,12:00,0,Public Bar,\n"
        "1001,Jane Smith,2026-03-18,09:00,12:00,0,Public Bar,\n"
        "1001,Jane Smith,2026-03-18,17:00,22:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    expected = (FIXTURES / "expected_pay_week.xml").read_text(encoding="utf-8")
    assert convert_file(csv, FIXTURES / "mappings") == expected


def test_unmapped_department_fails_with_message() -> None:
    with pytest.raises(ConversionError) as ei:
        convert_file(
            FIXTURES / "unmapped_dept.csv",
            FIXTURES / "mappings",
        )
    msg = str(ei.value)
    assert "first at Row 2" in msg
    assert "Unmapped department" in msg
    assert "Unknown Job" in msg


def test_surrogate_user_id_hr_style_headers(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "First name,Last name,Start Date,In,Out,Title,Start - location\n"
        "Jane,Smith,2026-03-18,09:00,12:00,Public Bar,Downtown\n",
        encoding="utf-8",
    )
    mappings = tmp_path / "mappings"
    mappings.mkdir()
    (mappings / "departments.csv").write_text("key,department_id\nPublic Bar,11\n", encoding="utf-8")
    (mappings / "employees.csv").write_text(
        "connecteam_user_id,time_card_no,employee_name\n"
        "Jane Smith,WE42,Jane Smith\n",
        encoding="utf-8",
    )
    xml = convert_file(csv, mappings)
    assert "WE42" in xml
    assert "Jane Smith" in xml


def test_unmapped_employee_aggregated_across_rows(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "777,X,2026-03-16,10:00,11:00,0,Public Bar,\n"
        "777,X,2026-03-17,10:00,11:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    with pytest.raises(ConversionError) as ei:
        convert_file(csv, FIXTURES / "mappings")
    msg = str(ei.value)
    assert "'777'" in msg
    assert "2 rows" in msg
    assert "first at Row 2" in msg


def test_late_first_differs_from_midpoint_when_paid_seconds_odd(tmp_path: Path) -> None:
    csv = tmp_path / "ts.csv"
    csv.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira Kotagama,2026-03-20,10:00,12:00:01,1,Public Bar,\n",
        encoding="utf-8",
    )
    mid = convert_file(csv, FIXTURES / "mappings", break_paid_split="midpoint")
    late = convert_file(csv, FIXTURES / "mappings", break_paid_split="late_first")
    assert "T10:59:30" in mid
    assert "T10:59:31" in late
    assert mid != late


def test_employee_name_mismatch_one_line_per_row_like_browser(tmp_path: Path) -> None:
    """When employees.csv sets employee_name, each mismatch row is reported (aggregated ConversionError)."""
    mdir = tmp_path / "mappings"
    mdir.mkdir()
    (mdir / "departments.csv").write_text(
        (FIXTURES / "mappings" / "departments.csv").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    (mdir / "employees.csv").write_text(
        "connecteam_user_id,time_card_no,employee_name\n"
        "614,614,Ledger Name Only\n"
        "1001,1001,Jane Smith\n",
        encoding="utf-8",
    )
    with pytest.raises(ConversionError) as ei:
        convert_file(FIXTURES / "pay_week_sample.csv", mdir)
    msg = str(ei.value)
    assert "Conversion failed" in msg
    assert msg.count("employee_name mismatch") == 2
    assert "Row 2:" in msg
    assert "Row 3:" in msg
    assert "Ledger Name Only" in msg
    assert "Akira Kotagama" in msg
