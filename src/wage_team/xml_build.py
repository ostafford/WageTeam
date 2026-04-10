from __future__ import annotations

import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Iterable

from wage_team.datetime_utils import format_iso


def _is_xml10_char(codepoint: int) -> bool:
    """XML 1.0 character (Char production): tab, LF, CR, and valid Unicode excluding surrogates."""
    return (
        codepoint in (0x9, 0xA, 0xD)
        or 0x20 <= codepoint <= 0xD7FF
        or 0xE000 <= codepoint <= 0xFFFD
        or 0x10000 <= codepoint <= 0x10FFFF
    )


def sanitize_xml10_text(value: str) -> str:
    """Remove characters illegal in XML 1.0 character data so output stays well-formed."""
    return "".join(ch for ch in value if _is_xml10_char(ord(ch)))


@dataclass
class Segment:
    start: datetime
    finish: datetime
    department_id: str


@dataclass
class ShiftDay:
    shift_date: date
    segments: list[Segment] = field(default_factory=list)


@dataclass
class EmployeeCard:
    time_card_no: str
    employee_name: str
    shift_days: list[ShiftDay] = field(default_factory=list)

    def total_hours_decimal(self) -> float:
        total_sec = 0.0
        for day in self.shift_days:
            for seg in day.segments:
                total_sec += (seg.finish - seg.start).total_seconds()
        return round(total_sec / 3600.0, 4)


def build_timecards_tree(cards: Iterable[EmployeeCard]) -> ET.Element:
    root = ET.Element("TimeCards")
    root.set("Version", "2.3")
    sorted_cards = sorted(
        cards,
        key=lambda c: (int(c.time_card_no) if c.time_card_no.isdigit() else 0, c.time_card_no),
    )
    for card in sorted_cards:
        tc = ET.SubElement(root, "TimeCard")
        n = ET.SubElement(tc, "TimeCardNo")
        n.text = sanitize_xml10_text(card.time_card_no)
        en = ET.SubElement(tc, "EmployeeName")
        en.text = sanitize_xml10_text(card.employee_name)

        for day in sorted(card.shift_days, key=lambda d: d.shift_date):
            sh_el = ET.SubElement(tc, "Shift")
            for seg in sorted(day.segments, key=lambda s: s.start):
                hours = ET.SubElement(sh_el, "ShiftHours")
                st = ET.SubElement(hours, "StartTime")
                st.text = format_iso(seg.start)
                ft = ET.SubElement(hours, "FinishTime")
                ft.text = format_iso(seg.finish)
                dep = ET.SubElement(hours, "Department")
                dep.text = sanitize_xml10_text(seg.department_id)
                job = ET.SubElement(hours, "Job")
                job.text = ""

        th = ET.SubElement(tc, "TotalHours")
        th.text = f"{card.total_hours_decimal():.4f}".rstrip("0").rstrip(".")
        if th.text == "":
            th.text = "0"

    return root


def tree_to_string(root: ET.Element) -> str:
    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(
        root, encoding="unicode", xml_declaration=False
    )
