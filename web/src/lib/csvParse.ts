import { RowParseError } from "./errors.js";
import { parseCsvLine, splitLines } from "./csvRows.js";
import { normalizeCsvText } from "./text.js";

export const COLUMN_ALIASES: Record<string, readonly string[]> = {
  user_id: [
    "user id",
    "userid",
    "employee number",
    "employee id",
    "employee no",
    "employee #",
  ],
  employee_name: ["employee name", "employee", "name", "staff name"],
  shift_date: ["date", "shift date", "work date", "day"],
  start_time: ["start time", "start", "clock in", "clock-in", "time in"],
  end_time: ["end time", "end", "finish", "clock out", "clock-out", "time out"],
  break_minutes: [
    "total break time",
    "break",
    "break (minutes)",
    "break minutes",
    "meal break",
  ],
  job: ["job", "job name", "role", "position"],
  location: ["location", "site", "work site"],
};

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .join(" ");
}

function buildHeaderMap(fieldnames: (string | undefined)[]): Record<string, string> {
  const inv: Record<string, string> = {};
  for (const raw of fieldnames) {
    if (raw === undefined || raw === null) {
      continue;
    }
    const n = normalizeHeader(raw);
    inv[n] = raw;
  }
  const result: Record<string, string> = {};
  for (const [canonical, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      if (alias in inv) {
        result[canonical] = inv[alias]!;
        break;
      }
    }
  }
  return result;
}

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export interface Hms {
  h: number;
  min: number;
  s: number;
}

function datePartsValid(y: number, m: number, d: number): boolean {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Match Python strptime order: %Y-%m-%d, %d/%m/%Y, %d-%m-%Y, %m/%d/%Y */
export function parseDate(value: string, rowNumber: number): Ymd {
  const v = value.trim();
  if (!v) {
    throw new RowParseError(rowNumber, "empty date");
  }
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]),
      mo = Number(m[2]),
      d = Number(m[3]);
    if (datePartsValid(y, mo, d)) {
      return { y, m: mo, d };
    }
  }
  const slash = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const a = Number(slash[1]),
      b = Number(slash[2]),
      y = Number(slash[3]);
    if (datePartsValid(y, b, a)) {
      return { y, m: b, d: a };
    }
    if (datePartsValid(y, a, b)) {
      return { y, m: a, d: b };
    }
  }
  m = v.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) {
    const d = Number(m[1]),
      mo = Number(m[2]),
      y = Number(m[3]);
    if (datePartsValid(y, mo, d)) {
      return { y, m: mo, d };
    }
  }
  throw new RowParseError(rowNumber, `unrecognized date format: ${JSON.stringify(v)}`);
}

export function parseTime(value: string, rowNumber: number): Hms {
  const v = value.trim();
  if (!v) {
    throw new RowParseError(rowNumber, "empty time");
  }
  let m = v.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m) {
    return { h: Number(m[1]), min: Number(m[2]), s: Number(m[3]) };
  }
  m = v.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    return { h: Number(m[1]), min: Number(m[2]), s: 0 };
  }
  throw new RowParseError(rowNumber, `unrecognized time format: ${JSON.stringify(v)}`);
}

export function parseBreakMinutes(value: string, rowNumber: number): number {
  const v = value.trim();
  if (v === "") {
    return 0;
  }
  const n = Number.parseFloat(v);
  if (Number.isNaN(n)) {
    throw new RowParseError(rowNumber, `invalid break minutes: ${JSON.stringify(v)}`);
  }
  if (n < 0) {
    throw new RowParseError(rowNumber, `negative break minutes: ${JSON.stringify(v)}`);
  }
  return Math.round(n);
}

export interface SourceRow {
  rowNumber: number;
  connecteamUserId: string;
  employeeName: string;
  shiftDate: Ymd;
  startTime: Hms;
  endTime: Hms;
  breakMinutes: number;
  job: string;
  location: string;
}

function dictRowsFromText(text: string): { fieldnames: string[]; rows: Record<string, string>[] } {
  const lines = splitLines(normalizeCsvText(text));
  if (lines.length === 0) {
    return { fieldnames: [], rows: [] };
  }
  const headerCells = parseCsvLine(lines[0]!);
  const fieldnames = headerCells;
  const rows: Record<string, string>[] = [];
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li]!;
    if (line.trim() === "") {
      continue;
    }
    const cells = parseCsvLine(line);
    const row: Record<string, string> = {};
    for (let j = 0; j < fieldnames.length; j++) {
      const key = fieldnames[j]!;
      row[key] = cells[j] ?? "";
    }
    rows.push(row);
  }
  return { fieldnames, rows };
}

export function iterSourceRows(csvText: string, maxDataRows: number | null = null): SourceRow[] {
  const { fieldnames, rows } = dictRowsFromText(csvText);
  if (fieldnames.length === 0) {
    throw new RowParseError(1, "CSV has no header row");
  }
  const headerMap = buildHeaderMap(fieldnames);
  const required = ["user_id", "employee_name", "shift_date", "start_time", "end_time"] as const;
  const missing = required.filter((f) => !(f in headerMap));
  if (missing.length) {
    throw new RowParseError(
      1,
      "missing required columns (after alias map): " +
        missing.join(", ") +
        `; found headers: ${JSON.stringify(fieldnames)}`,
    );
  }

  const out: SourceRow[] = [];
  for (let idx = 0; idx < rows.length; idx++) {
    const raw = rows[idx]!;
    const i = idx + 2;
    const cell = (field: string): string => {
      const col = headerMap[field]!;
      return (raw[col] ?? "").trim();
    };
    const uid = cell("user_id");
    const name = cell("employee_name");
    if (!uid) {
      throw new RowParseError(i, "missing user id");
    }
    if (!name) {
      throw new RowParseError(i, "missing employee name");
    }
    const d = parseDate(cell("shift_date"), i);
    const st = parseTime(cell("start_time"), i);
    const et = parseTime(cell("end_time"), i);
    const br =
      "break_minutes" in headerMap ? parseBreakMinutes(cell("break_minutes"), i) : 0;
    const job = "job" in headerMap ? cell("job") : "";
    const loc = "location" in headerMap ? cell("location") : "";
    out.push({
      rowNumber: i,
      connecteamUserId: uid,
      employeeName: name,
      shiftDate: d,
      startTime: st,
      endTime: et,
      breakMinutes: br,
      job,
      location: loc,
    });
  }
  if (maxDataRows !== null && out.length > maxDataRows) {
    throw new RowParseError(1, `CSV has ${out.length} data rows; exceeds limit (${maxDataRows})`);
  }
  return out;
}
