import { loadDepartments } from "./mappings.js";
import { escapeCsvField } from "./xlsxToCsv.js";

const HEADER =
  "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location";

function unescapeXmlText(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function elementInner(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "m");
  const m = xml.match(re);
  if (!m) {
    return null;
  }
  return unescapeXmlText(m[1]!.trim());
}

/** department_id -> one deterministic department key (for Job column). */
export function departmentIdToJobKey(departmentsCsvText: string): Record<string, string> {
  const keyToId = loadDepartments(departmentsCsvText, "departments.csv");
  const idToKeys = new Map<string, string[]>();
  for (const [key, id] of Object.entries(keyToId)) {
    const list = idToKeys.get(id) ?? [];
    list.push(key);
    idToKeys.set(id, list);
  }
  const out: Record<string, string> = {};
  for (const [id, keys] of idToKeys) {
    keys.sort();
    out[id] = keys[0]!;
  }
  return out;
}

function isoToDateAndTime(iso: string): { date: string; time: string } {
  const t = iso.trim();
  const m = t.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?/);
  if (!m) {
    return { date: "", time: "" };
  }
  const date = m[1]!;
  const sec = m[3] !== undefined ? `:${m[3]}` : "";
  const time = `${m[2]!}${sec}`;
  return { date, time };
}

interface ShiftHourRow {
  timeCardNo: string;
  employeeName: string;
  startIso: string;
  finishIso: string;
  departmentId: string;
}

function shiftHoursInTimeCard(block: string): ShiftHourRow[] {
  const timeCardNo = elementInner(block, "TimeCardNo") ?? "";
  const employeeName = elementInner(block, "EmployeeName") ?? "";
  const rows: ShiftHourRow[] = [];
  const re = /<ShiftHours>([\s\S]*?)<\/ShiftHours>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const inner = m[1]!;
    const startIso = elementInner(inner, "StartTime") ?? "";
    const finishIso = elementInner(inner, "FinishTime") ?? "";
    const departmentId = elementInner(inner, "Department") ?? "";
    rows.push({ timeCardNo, employeeName, startIso, finishIso, departmentId });
  }
  return rows;
}

/**
 * Best-effort export from WageEasy TimeCards v2.3 XML to Connecteam-style CSV.
 * One row per `<ShiftHours>`. Break is always 0; User ID uses TimeCardNo (not stored in WTC).
 */
export function wtcXmlToCsv(xml: string, departmentsCsvText: string): string {
  const trimmed = xml.trim();
  if (!trimmed.includes("<TimeCards")) {
    throw new Error("Not a WageEasy TimeCards XML file (missing TimeCards root).");
  }
  const idToJob = departmentIdToJobKey(departmentsCsvText);
  const lines: string[] = [HEADER];
  const cardRe = /<TimeCard>([\s\S]*?)<\/TimeCard>/g;
  let cm: RegExpExecArray | null;
  while ((cm = cardRe.exec(trimmed)) !== null) {
    const cardBlock = cm[1]!;
    for (const seg of shiftHoursInTimeCard(cardBlock)) {
      const { date: d0, time: sTime } = isoToDateAndTime(seg.startIso);
      const { time: eTime } = isoToDateAndTime(seg.finishIso);
      const job = idToJob[seg.departmentId] ?? seg.departmentId;
      const row = [
        seg.timeCardNo,
        seg.employeeName,
        d0,
        sTime,
        eTime,
        "0",
        job,
        "",
      ].map(escapeCsvField);
      lines.push(row.join(","));
    }
  }
  if (lines.length <= 1) {
    throw new Error("No time entries found in TimeCards XML.");
  }
  return lines.join("\n");
}

export function isWtcOrXmlTimecardsFile(file: File): boolean {
  const n = file.name.toLowerCase();
  return (
    n.endsWith(".wtc") ||
    n.endsWith(".xml") ||
    file.type === "application/xml" ||
    file.type === "text/xml"
  );
}
