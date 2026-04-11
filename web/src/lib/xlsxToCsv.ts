import type { Cell } from "exceljs";
import { isRecognizedTimesheetHeaderRow } from "./csvParse.js";

/** Mirrors exceljs `ValueType` so we can compare `cell.type` without eagerly loading exceljs. */
const CellValueType = {
  Formula: 6,
  Number: 2,
  Date: 4,
} as const;

/** RFC 4180-style field escaping for one row. */
export function escapeCsvField(value: string): string {
  if (/[\r\n",]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function matrixToCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvField).join(",")).join("\n");
}

function rowAllBlank(cells: string[]): boolean {
  return cells.every((c) => c.trim() === "");
}

function normalizeHeaderLabel(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .join(" ");
}

/** Normalized headers that map to shift_date in csvParse (subset for XLSX hints). */
const DATE_LIKE_HEADERS = new Set([
  "start date",
  "end date",
  "date",
  "shift date",
  "work date",
  "day",
]);

/** Normalized headers that map to start_time / end_time in csvParse (subset). */
const TIME_LIKE_HEADERS = new Set([
  "in",
  "out",
  "start time",
  "end time",
  "start",
  "end",
  "finish",
  "clock in",
  "clock-in",
  "clock out",
  "clock-out",
  "time in",
  "time out",
]);

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Calendar YYYY-MM-DD from Excel day serial (UTC calendar day, matches common OOXML). */
function formatYmdFromExcelDaySerial(day: number): string {
  const ms = (day - 25569) * 86400000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** Time of day from 0..1 fraction of a day (Excel time-only cells). */
function formatHmsFromDayFraction(frac: number): string {
  const f = frac % 1;
  const sec = Math.round((f < 0 ? f + 1 : f) * 86400) % 86400;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return s === 0 ? `${pad2(h)}:${pad2(m)}` : `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

function formatJsDateForTimesheet(d: Date): string {
  const h = d.getHours();
  const min = d.getMinutes();
  const s = d.getSeconds();
  const ms = d.getMilliseconds();
  if (h === 0 && min === 0 && s === 0 && ms === 0) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return s === 0 && ms === 0
    ? `${pad2(h)}:${pad2(min)}`
    : `${pad2(h)}:${pad2(min)}:${pad2(s)}`;
}

function formatExcelNumber(n: number, headerNorm: string | null): string {
  if (!Number.isFinite(n)) {
    return "";
  }
  if (n === 0) {
    return "0";
  }
  if (n > 0 && n < 1) {
    return formatHmsFromDayFraction(n);
  }
  const day = Math.floor(n);
  const frac = n - day;
  if (day >= 1 && frac > 1e-9) {
    if (headerNorm && TIME_LIKE_HEADERS.has(headerNorm)) {
      return formatHmsFromDayFraction(frac);
    }
    if (headerNorm && DATE_LIKE_HEADERS.has(headerNorm)) {
      return formatYmdFromExcelDaySerial(day);
    }
    return formatYmdFromExcelDaySerial(day);
  }
  if (day >= 1) {
    return formatYmdFromExcelDaySerial(day);
  }
  return String(n);
}

function formatUnknownValue(val: unknown, headerNorm: string | null): string {
  if (val instanceof Date) {
    return formatJsDateForTimesheet(val);
  }
  if (typeof val === "number") {
    return formatExcelNumber(val, headerNorm);
  }
  if (typeof val === "string") {
    return val.trim();
  }
  if (val && typeof val === "object" && "richText" in val) {
    const rt = val as { richText: Array<{ text?: string }> };
    const s = (rt.richText ?? []).map((t) => t.text ?? "").join("");
    return s.trim();
  }
  return "";
}

/**
 * Readable cell text for timesheet CSV export when ExcelJS `.text` is empty
 * (e.g. formula cached result, date/time as serial without rendered text).
 */
function looksLikeExcelDaySerialString(s: string): boolean {
  return /^\d{5}(\.\d+)?$/.test(s);
}

export function cellPlainTextForTimesheet(cell: Cell, columnHeaderNorm: string | null): string {
  const c = cell.master;
  const primary = (c.text ?? "").trim();
  if (primary) {
    if (
      columnHeaderNorm &&
      DATE_LIKE_HEADERS.has(columnHeaderNorm) &&
      looksLikeExcelDaySerialString(primary) &&
      (c.type === CellValueType.Number || typeof c.value === "number")
    ) {
      const n = Number.parseFloat(primary);
      if (Number.isFinite(n)) {
        return formatExcelNumber(n, columnHeaderNorm);
      }
    }
    return primary;
  }

  if (c.type === CellValueType.Formula) {
    const r = c.result;
    if (r !== undefined && r !== null && r !== "") {
      return formatUnknownValue(r, columnHeaderNorm);
    }
  }

  if (c.type === CellValueType.Number || c.type === CellValueType.Date) {
    return formatUnknownValue(c.value, columnHeaderNorm);
  }

  return formatUnknownValue(c.value, columnHeaderNorm);
}

/**
 * Parse the first worksheet of a Connecteam-style timesheet .xlsx and return UTF-8 CSV text.
 * Uses formatted text when present; otherwise derives strings from values (dates, times, Excel serials, formula results).
 */
export async function xlsxTimesheetBufferToCsvText(buffer: ArrayBuffer): Promise<string> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) {
    throw new Error("Timesheet XLSX has no worksheets.");
  }

  let maxCol = 0;
  ws.eachRow((row) => {
    row.eachCell({ includeEmpty: false }, (_cell, colNumber) => {
      maxCol = Math.max(maxCol, colNumber);
    });
  });
  if (maxCol === 0) {
    throw new Error("Timesheet XLSX has no data rows.");
  }

  const lastRow = ws.actualRowCount ?? ws.rowCount;
  if (!lastRow || lastRow < 1) {
    throw new Error("Timesheet XLSX has no data rows.");
  }

  /** Preamble/title rows: find the first row whose cells match Connecteam timesheet headers. */
  const MAX_HEADER_SCAN = 50;
  const scanLimit = Math.min(lastRow, MAX_HEADER_SCAN);

  const extractRowPlainTexts = (r: number): string[] => {
    const row = ws.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= maxCol; c++) {
      cells.push(cellPlainTextForTimesheet(row.getCell(c), null));
    }
    return cells;
  };

  let headerRowNum = 1;
  let foundHeader = false;
  for (let r = 1; r <= scanLimit; r++) {
    if (isRecognizedTimesheetHeaderRow(extractRowPlainTexts(r))) {
      headerRowNum = r;
      foundHeader = true;
      break;
    }
  }
  if (!foundHeader) {
    headerRowNum = 1;
  }

  const headerNorms = extractRowPlainTexts(headerRowNum).map((h) => normalizeHeaderLabel(h));

  const rows: string[][] = [];
  for (let r = headerRowNum; r <= lastRow; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= maxCol; c++) {
      const cell = row.getCell(c);
      const headerNorm =
        r === headerRowNum ? null : headerNorms[c - 1] !== undefined ? headerNorms[c - 1]! : null;
      cells.push(cellPlainTextForTimesheet(cell, headerNorm));
    }
    rows.push(cells);
  }

  while (rows.length > 0 && rowAllBlank(rows[rows.length - 1]!)) {
    rows.pop();
  }
  if (rows.length === 0) {
    throw new Error("Timesheet XLSX has no data rows.");
  }

  return matrixToCsv(rows);
}

export function isXlsxTimesheetFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}
