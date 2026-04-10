import { formatIso } from "./datetimeUtils.js";

function isXml10Char(codepoint: number): boolean {
  return (
    codepoint === 0x9 ||
    codepoint === 0xa ||
    codepoint === 0xd ||
    (codepoint >= 0x20 && codepoint <= 0xd7ff) ||
    (codepoint >= 0xe000 && codepoint <= 0xfffd) ||
    (codepoint >= 0x10000 && codepoint <= 0x10ffff)
  );
}

export function sanitizeXml10Text(value: string): string {
  let out = "";
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    if (isXml10Char(cp)) {
      out += ch;
    }
  }
  return out;
}

function escapeXmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface Segment {
  start: Date;
  finish: Date;
  departmentId: string;
}

export interface ShiftDay {
  shiftDateKey: string;
  segments: Segment[];
}

export interface EmployeeCard {
  timeCardNo: string;
  employeeName: string;
  shiftDays: ShiftDay[];
}

function totalHoursDecimal(card: EmployeeCard): number {
  let totalSec = 0;
  for (const day of card.shiftDays) {
    for (const seg of day.segments) {
      totalSec += (seg.finish.getTime() - seg.start.getTime()) / 1000;
    }
  }
  return Math.round((totalSec / 3600) * 10000) / 10000;
}

function formatTotalHours(th: number): string {
  const s = th.toFixed(4).replace(/\.?0+$/, "");
  return s === "" ? "0" : s;
}

function cardSortKey(tc: string): [number, string] {
  return [/^\d+$/.test(tc) ? Number.parseInt(tc, 10) : 0, tc];
}

export function buildTimecardsXml(cards: EmployeeCard[]): string {
  const sorted = [...cards].sort((a, b) => {
    const [na, sa] = cardSortKey(a.timeCardNo);
    const [nb, sb] = cardSortKey(b.timeCardNo);
    if (na !== nb) {
      return na - nb;
    }
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  lines.push('<TimeCards Version="2.3">');

  for (const card of sorted) {
    lines.push("  <TimeCard>");
    lines.push(`    <TimeCardNo>${escapeXmlText(sanitizeXml10Text(card.timeCardNo))}</TimeCardNo>`);
    lines.push(`    <EmployeeName>${escapeXmlText(sanitizeXml10Text(card.employeeName))}</EmployeeName>`);

    const daysSorted = [...card.shiftDays].sort((a, b) =>
      a.shiftDateKey < b.shiftDateKey ? -1 : a.shiftDateKey > b.shiftDateKey ? 1 : 0,
    );

    for (const day of daysSorted) {
      lines.push("    <Shift>");
      const segs = [...day.segments].sort((a, b) => a.start.getTime() - b.start.getTime());
      for (const seg of segs) {
        lines.push("      <ShiftHours>");
        lines.push(`        <StartTime>${escapeXmlText(formatIso(seg.start))}</StartTime>`);
        lines.push(`        <FinishTime>${escapeXmlText(formatIso(seg.finish))}</FinishTime>`);
        lines.push(`        <Department>${escapeXmlText(sanitizeXml10Text(seg.departmentId))}</Department>`);
        lines.push("        <Job />");
        lines.push("      </ShiftHours>");
      }
      lines.push("    </Shift>");
    }

    const th = formatTotalHours(totalHoursDecimal(card));
    lines.push(`    <TotalHours>${escapeXmlText(th)}</TotalHours>`);
    lines.push("  </TimeCard>");
  }

  lines.push("</TimeCards>");
  return lines.join("\n");
}
