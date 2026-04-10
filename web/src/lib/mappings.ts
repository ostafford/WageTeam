import { ConversionError } from "./errors.js";
import { normalizeCsvText } from "./text.js";
import { parseCsvLine, splitLines } from "./csvRows.js";

export interface EmployeeMapping {
  timeCardNo: string;
  employeeNameExpected: string | null;
}

function dictRowsFromText(text: string): { fieldnames: string[]; rows: Record<string, string>[] } {
  const lines = splitLines(normalizeCsvText(text));
  if (lines.length === 0) {
    return { fieldnames: [], rows: [] };
  }
  const fieldnames = parseCsvLine(lines[0]!);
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

export function loadDepartments(csvText: string, pathLabel: string): Record<string, string> {
  const { fieldnames, rows } = dictRowsFromText(csvText);
  if (fieldnames.length === 0) {
    throw new ConversionError(`${pathLabel}: empty or missing header`);
  }
  const fields: Record<string, string> = {};
  for (const h of fieldnames) {
    if (h) {
      fields[h.trim().toLowerCase()] = h;
    }
  }
  if (!("key" in fields) || !("department_id" in fields)) {
    throw new ConversionError(
      `${pathLabel}: require columns key, department_id; got ${JSON.stringify(fieldnames)}`,
    );
  }
  const out: Record<string, string> = {};
  for (const row of rows) {
    const key = (row[fields["key"]!] ?? "").trim();
    const dept = (row[fields["department_id"]!] ?? "").trim();
    if (!key) {
      continue;
    }
    if (!(key in out)) {
      out[key] = dept;
    }
  }
  return out;
}

export function loadEmployees(csvText: string, pathLabel: string): Record<string, EmployeeMapping> {
  const { fieldnames, rows } = dictRowsFromText(csvText);
  if (fieldnames.length === 0) {
    throw new ConversionError(`${pathLabel}: empty or missing header`);
  }
  const fn: Record<string, string> = {};
  for (const h of fieldnames) {
    if (h) {
      fn[h.trim().toLowerCase()] = h;
    }
  }
  const required = ["connecteam_user_id", "time_card_no"] as const;
  for (const r of required) {
    if (!(r in fn)) {
      throw new ConversionError(
        `${pathLabel}: require columns ${JSON.stringify(required)}; got ${JSON.stringify(fieldnames)}`,
      );
    }
  }
  const out: Record<string, EmployeeMapping> = {};
  for (const row of rows) {
    const uid = (row[fn["connecteam_user_id"]!] ?? "").trim();
    const tcn = (row[fn["time_card_no"]!] ?? "").trim();
    if (!uid) {
      continue;
    }
    const nameCol = fn["employee_name"];
    const expected =
      nameCol !== undefined ? (row[nameCol] ?? "").trim() : "";
    if (!(uid in out)) {
      out[uid] = {
        timeCardNo: tcn,
        employeeNameExpected: expected ? expected : null,
      };
    }
  }
  return out;
}

export function resolveDepartment(job: string, location: string, departments: Record<string, string>): string | null {
  const j = job.trim();
  if (j && j in departments) {
    return departments[j]!;
  }
  const loc = location.trim();
  if (loc && loc in departments) {
    return departments[loc]!;
  }
  return null;
}
