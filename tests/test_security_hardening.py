from pathlib import Path

import pytest
import xml.etree.ElementTree as ET

from wage_team.convert import convert_file
from wage_team.errors import ConversionError
from wage_team.xml_build import sanitize_xml10_text

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def test_sanitize_xml10_strips_nul_and_c0_controls() -> None:
    assert sanitize_xml10_text("a\x00b") == "ab"
    assert sanitize_xml10_text("x\x01y") == "xy"
    assert sanitize_xml10_text("tab\tok") == "tab\tok"
    assert sanitize_xml10_text("ok") == "ok"


def test_convert_strips_null_in_employee_name(tmp_path: Path) -> None:
    mdir = tmp_path / "mappings"
    mdir.mkdir()
    (mdir / "departments.csv").write_text(
        "key,department_id\nPublic Bar,11\n",
        encoding="utf-8",
    )
    (mdir / "employees.csv").write_text(
        "connecteam_user_id,time_card_no\n614,614\n",
        encoding="utf-8",
    )
    csv_path = tmp_path / "in.csv"
    csv_path.write_text(
        "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n"
        "614,Akira\x00Kotagama,2026-03-20,09:00,12:00,0,Public Bar,\n",
        encoding="utf-8",
    )
    xml = convert_file(csv_path, mdir)
    root = ET.fromstring(xml)
    assert root.find(".//EmployeeName").text == "AkiraKotagama"


def test_max_bytes_per_file_rejects_oversized_input(tmp_path: Path) -> None:
    p = tmp_path / "big.csv"
    p.write_bytes(b"x" * 200)
    with pytest.raises(ConversionError) as ei:
        convert_file(p, FIXTURES / "mappings", max_bytes_per_file=100)
    assert "exceeds" in str(ei.value)


def test_max_data_rows_rejects_pay_week_sample() -> None:
    with pytest.raises(ConversionError) as ei:
        convert_file(
            FIXTURES / "pay_week_sample.csv",
            FIXTURES / "mappings",
            max_data_rows=2,
        )
    assert "exceeds" in str(ei.value)
