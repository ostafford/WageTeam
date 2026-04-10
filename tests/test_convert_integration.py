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


def test_unmapped_department_fails_with_message() -> None:
    with pytest.raises(ConversionError) as ei:
        convert_file(
            FIXTURES / "unmapped_dept.csv",
            FIXTURES / "mappings",
        )
    msg = str(ei.value)
    assert "Row 2" in msg
    assert "unmapped department" in msg
    assert "Unknown Job" in msg
