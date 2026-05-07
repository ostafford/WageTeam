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
  first_name: ["first name"],
  last_name: ["last name"],
  /** Prefer "start date" before generic "date" when both exist. */
  shift_date: ["start date", "date", "shift date", "work date", "day"],
  start_time: ["start time", "start", "clock in", "clock-in", "time in", "in"],
  end_time: ["end time", "end", "finish", "clock out", "clock-out", "time out", "out"],
  break_minutes: [
    "total break time",
    "break",
    "break (minutes)",
    "break minutes",
    "meal break",
  ],
  job: ["title", "job", "job name", "role", "position"],
  location: ["location", "site", "work site", "start - location"],
};

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .join(" ");
}

/** Canonical logical field → exact CSV column header string from the file. */
export type TimesheetHeaderMap = Record<string, string>;

/**
 * Infer canonical → column header from header row cells using {@link COLUMN_ALIASES}.
 */
export function buildHeaderMapFromFieldnames(fieldnames: (string | undefined)[]): TimesheetHeaderMap {
  const inv: Record<string, string> = {};
  for (const raw of fieldnames) {
    if (raw === undefined || raw === null) {
      continue;
    }
    const n = normalizeHeader(raw);
    inv[n] = raw;
  }
  const result: TimesheetHeaderMap = {};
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

function headerStringExistsInFieldnames(h: string, fieldnames: (string | undefined)[]): boolean {
  for (const raw of fieldnames) {
    if (raw !== undefined && raw !== null && raw === h) {
      return true;
    }
  }
  return false;
}

/**
 * Start from auto-detected map and overlay user picks (exact header strings must exist in the file).
 */
export function mergeHeaderMapWithOverrides(
  auto: TimesheetHeaderMap,
  overrides: Partial<TimesheetHeaderMap> | undefined,
  fieldnames: (string | undefined)[],
): TimesheetHeaderMap {
  if (!overrides) {
    return { ...auto };
  }
  const out = { ...auto };
  for (const [canonical, headerLabel] of Object.entries(overrides)) {
    if (!headerLabel || !headerLabel.trim()) {
      continue;
    }
    const h = headerLabel.trim();
    if (headerStringExistsInFieldnames(h, fieldnames)) {
      out[canonical] = h;
    }
  }
  return out;
}

/**
 * Build a header map from explicit UI choices (guided wizard). Omits optional keys when unset.
 * Use with {@link iterSourceRows} `options.headerMap`.
 */
export function buildExplicitTimesheetHeaderMap(opts: {
  fieldnames: string[];
  shift_date: string;
  start_time: string;
  end_time: string;
  nameMode: "single" | "composite";
  employee_name?: string;
  first_name?: string;
  last_name?: string;
  user_id?: string;
  break_minutes?: string;
  job?: string;
  location?: string;
}): TimesheetHeaderMap {
  const m: TimesheetHeaderMap = {};
  const set = (k: string, v: string | undefined) => {
    if (v && v.trim() && headerStringExistsInFieldnames(v.trim(), opts.fieldnames)) {
      m[k] = v.trim();
    }
  };
  set("shift_date", opts.shift_date);
  set("start_time", opts.start_time);
  set("end_time", opts.end_time);
  if (opts.nameMode === "single") {
    set("employee_name", opts.employee_name);
  } else {
    set("first_name", opts.first_name);
    set("last_name", opts.last_name);
  }
  set("user_id", opts.user_id);
  set("break_minutes", opts.break_minutes);
  set("job", opts.job);
  set("location", opts.location);
  return m;
}

/** Validate a resolved header map; returns human-readable errors (empty if ok). */
export function validateTimesheetHeaderMap(
  headerMap: TimesheetHeaderMap,
  fieldnames?: string[],
): string[] {
  const errs: string[] = [];
  const hasName =
    Boolean(headerMap["employee_name"]) ||
    (Boolean(headerMap["first_name"]) && Boolean(headerMap["last_name"]));
  for (const req of ["shift_date", "start_time", "end_time"] as const) {
    if (!headerMap[req]) {
      errs.push(`missing required field mapping: ${req}`);
    }
  }
  if (!hasName) {
    errs.push("missing employee name: map employee_name or both first_name and last_name");
  }
  if (fieldnames !== undefined) {
    for (const [k, col] of Object.entries(headerMap)) {
      if (!col || !col.trim()) {
        continue;
      }
      if (!headerStringExistsInFieldnames(col.trim(), fieldnames)) {
        errs.push(`column ${JSON.stringify(col)} for ${k} is not in the file header row`);
      }
    }
  }
  return errs;
}

function hasCompositeNameColumns(headerMap: Record<string, string>): boolean {
  return "first_name" in headerMap && "last_name" in headerMap;
}

/**
 * True when header cells (one string per column, including empties) resolve to the same
 * column set required by {@link iterSourceRows} (shift date, start/end time, name source).
 * Used by the XLSX importer to find the real header row under title/preamble rows.
 */
export function isRecognizedTimesheetHeaderRow(fieldnames: (string | undefined)[]): boolean {
  const headerMap = buildHeaderMapFromFieldnames(fieldnames);
  const hasName =
    "employee_name" in headerMap || hasCompositeNameColumns(headerMap);
  const hasCore =
    "shift_date" in headerMap && "start_time" in headerMap && "end_time" in headerMap;
  return hasCore && hasName;
}

/** True when date and both clock times are blank (subtitle / junk row); skip regardless of name or user id. */
function isSkippableNonDataRowAllCoreEmpty(
  raw: Record<string, string>,
  headerMap: Record<string, string>,
): boolean {
  const g = (field: string): string => {
    const col = headerMap[field];
    if (!col) {
      return "";
    }
    return (raw[col] ?? "").trim();
  };
  return !g("shift_date") && !g("start_time") && !g("end_time");
}

function isBlankSpacerDataRow(
  raw: Record<string, string>,
  headerMap: Record<string, string>,
  useSurrogateUserId: boolean,
): boolean {
  const g = (field: string): string => {
    const col = headerMap[field];
    if (!col) {
      return "";
    }
    return (raw[col] ?? "").trim();
  };
  if (g("shift_date") || g("start_time") || g("end_time")) {
    return false;
  }
  let name = "";
  if ("employee_name" in headerMap) {
    name = g("employee_name");
  } else if (hasCompositeNameColumns(headerMap)) {
    name = [g("first_name"), g("last_name")].filter(Boolean).join(" ").trim();
  }
  if (name) {
    return false;
  }
  if (!useSurrogateUserId && g("user_id")) {
    return false;
  }
  return true;
}

function resolveEmployeeName(
  raw: Record<string, string>,
  headerMap: Record<string, string>,
  rowNumber: number,
): string {
  const cell = (field: string): string => {
    const col = headerMap[field]!;
    return (raw[col] ?? "").trim();
  };
  if ("employee_name" in headerMap) {
    return cell("employee_name");
  }
  if (hasCompositeNameColumns(headerMap)) {
    const first = cell("first_name");
    const last = cell("last_name");
    return [first, last].filter(Boolean).join(" ").trim();
  }
  throw new RowParseError(rowNumber, "missing employee name source columns");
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

/** English month abbreviations (JavaScript Date.toString() and spreadsheet exports). */
const EN_MONTH_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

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
  const jsDate = v.match(/^([A-Za-z]{3})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\b/);
  if (jsDate) {
    const mo = EN_MONTH_ABBR[jsDate[2]!.toLowerCase()];
    if (mo !== undefined) {
      const y = Number(jsDate[4]),
        d = Number(jsDate[3]);
      if (datePartsValid(y, mo, d)) {
        return { y, m: mo, d };
      }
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
  m = v.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])$/);
  if (m) {
    const h12 = Number(m[1]),
      min = Number(m[2]),
      s = m[3] !== undefined ? Number(m[3]) : 0;
    const ap = m[4]!.toUpperCase();
    if (h12 >= 1 && h12 <= 12 && min >= 0 && min <= 59 && s >= 0 && s <= 59) {
      if (ap === "AM") {
        return { h: h12 === 12 ? 0 : h12, min, s };
      }
      if (ap === "PM") {
        return { h: h12 === 12 ? 12 : h12 + 12, min, s };
      }
    }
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

/** Header cells from the first line of CSV text (for column-mapping UI). */
export function getTimesheetHeaderFieldnames(csvText: string): string[] {
  const { fieldnames } = dictRowsFromText(csvText);
  return fieldnames;
}

export interface IterSourceRowsOptions {
  /** If set, merged with alias-based detection (overrides win for same canonical key). */
  headerMapOverrides?: Partial<TimesheetHeaderMap>;
  /** If set, used as the full map (no alias detection). Must pass {@link validateTimesheetHeaderMap}. */
  headerMap?: TimesheetHeaderMap;
}

export function iterSourceRows(
  csvText: string,
  maxDataRows: number | null = null,
  options?: IterSourceRowsOptions,
): SourceRow[] {
  const { fieldnames, rows } = dictRowsFromText(csvText);
  if (fieldnames.length === 0) {
    throw new RowParseError(1, "CSV has no header row");
  }
  const headerMap =
    options?.headerMap !== undefined
      ? { ...options.headerMap }
      : mergeHeaderMapWithOverrides(buildHeaderMapFromFieldnames(fieldnames), options?.headerMapOverrides, fieldnames);
  const vErrs = validateTimesheetHeaderMap(headerMap, fieldnames);
  if (vErrs.length) {
    throw new RowParseError(1, vErrs.join("; "));
  }
  const useSurrogateUserId = !("user_id" in headerMap);

  const out: SourceRow[] = [];
  let lastResolvedShiftDate: Ymd | null = null;
  for (let idx = 0; idx < rows.length; idx++) {
    const raw = rows[idx]!;
    const i = idx + 2;
    const cell = (field: string): string => {
      const col = headerMap[field]!;
      return (raw[col] ?? "").trim();
    };
    if (isSkippableNonDataRowAllCoreEmpty(raw, headerMap)) {
      continue;
    }
    if (isBlankSpacerDataRow(raw, headerMap, useSurrogateUserId)) {
      continue;
    }
    const name = resolveEmployeeName(raw, headerMap, i);
    let uid: string;
    if (useSurrogateUserId) {
      uid = name;
    } else {
      uid = cell("user_id");
    }
    if (!uid) {
      throw new RowParseError(i, "missing user id");
    }
    if (!name) {
      throw new RowParseError(i, "missing employee name");
    }
    const dateRaw = cell("shift_date");
    const startRaw = cell("start_time");
    const endRaw = cell("end_time");
    let d: Ymd;
    if (dateRaw) {
      d = parseDate(dateRaw, i);
    } else {
      if (!startRaw || !endRaw) {
        throw new RowParseError(i, "empty date");
      }
      if (lastResolvedShiftDate === null) {
        throw new RowParseError(
          i,
          "empty date with no previous row to inherit from (merged dates must follow a row with an explicit date)",
        );
      }
      d = lastResolvedShiftDate;
    }
    const st = parseTime(startRaw, i);
    const et = parseTime(endRaw, i);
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
    lastResolvedShiftDate = d;
  }
  if (maxDataRows !== null && out.length > maxDataRows) {
    throw new RowParseError(1, `CSV has ${out.length} data rows; exceeds limit (${maxDataRows})`);
  }
  return out;
}
