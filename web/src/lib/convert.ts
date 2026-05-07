import { breakPaidSegments, type BreakPaidSplit } from "./breakSplit.js";

export type { BreakPaidSplit } from "./breakSplit.js";
import { iterSourceRows, type IterSourceRowsOptions } from "./csvParse.js";
import { shiftStartEnd, ymdKey } from "./datetimeUtils.js";
import {
  ConversionError,
  EmployeeNameMismatchError,
  UnmappedDepartmentError,
  UnmappedEmployeeError,
} from "./errors.js";
import { loadDepartments, loadEmployees, resolveDepartment, type EmployeeMapping } from "./mappings.js";
import { buildTimecardsXml, type EmployeeCard, type Segment, type ShiftDay } from "./xmlBuild.js";

export interface ConvertOptions {
  maxBytesPerFile?: number | null;
  maxDataRows?: number | null;
  /** How to split paid time around an unpaid break (default midpoint). */
  breakPaidSplit?: BreakPaidSplit;
  /** Optional Connecteam column map overrides or full map (see {@link iterSourceRows}). */
  timesheetParse?: IterSourceRowsOptions;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function ensureByteCap(label: string, text: string, maxBytes: number | null | undefined): void {
  if (maxBytes === null || maxBytes === undefined) {
    return;
  }
  const n = utf8ByteLength(text);
  if (n > maxBytes) {
    throw new ConversionError(
      `${label}: file is ${n} bytes; exceeds max bytes per file limit (${maxBytes})`,
    );
  }
}

function validateRow(
  row: ReturnType<typeof iterSourceRows>[number],
  employees: Record<string, EmployeeMapping>,
  departments: Record<string, string>,
): void {
  if (!(row.connecteamUserId in employees)) {
    throw new UnmappedEmployeeError(row.rowNumber, row.connecteamUserId);
  }
  const em = employees[row.connecteamUserId]!;
  const nameStripped = row.employeeName.trim();
  if (em.employeeNameExpected && em.employeeNameExpected !== nameStripped) {
    throw new EmployeeNameMismatchError(row.rowNumber, em.employeeNameExpected, nameStripped);
  }
  const dept = resolveDepartment(row.job, row.location, departments);
  if (dept === null) {
    throw new UnmappedDepartmentError(row.rowNumber, row.job, row.location);
  }
}

function isConversionErr(e: unknown): e is ConversionError {
  return e instanceof ConversionError;
}

function bumpAgg<T extends { count: number; firstRow: number }>(map: Map<string, T>, key: string, init: () => T): void {
  const cur = map.get(key);
  if (!cur) {
    map.set(key, init());
    return;
  }
  cur.count += 1;
}

function formatUnmappedEmployeeSummary(connecteamUserId: string, count: number, firstRow: number): string {
  const rowsWord = count === 1 ? "row" : "rows";
  return (
    `Unmapped Connecteam user id ${JSON.stringify(connecteamUserId)}: ${count} ${rowsWord}, ` +
    `first at Row ${firstRow} (add to mappings/employees.csv)`
  );
}

function formatUnmappedDepartmentSummary(
  job: string,
  location: string,
  count: number,
  firstRow: number,
): string {
  const rowsWord = count === 1 ? "row" : "rows";
  return (
    `Unmapped department for job=${JSON.stringify(job)} location=${JSON.stringify(location)}: ` +
    `${count} ${rowsWord}, first at Row ${firstRow} (add key to mappings/departments.csv)`
  );
}

function departmentAggKey(job: string, location: string): string {
  return JSON.stringify([job, location]);
}

/**
 * Convert Connecteam timesheet + mapping CSV texts to WageEasy TimeCards v2.3 XML string.
 * All processing is in-memory; intended for browser or Node.
 */
export function convertFromTexts(
  inputCsvText: string,
  departmentsCsvText: string,
  employeesCsvText: string,
  options: ConvertOptions = {},
): string {
  const maxBytes = options.maxBytesPerFile ?? null;
  const maxRows = options.maxDataRows ?? null;
  const breakPaidSplit: BreakPaidSplit = options.breakPaidSplit ?? "midpoint";

  ensureByteCap("departments.csv", departmentsCsvText, maxBytes);
  ensureByteCap("employees.csv", employeesCsvText, maxBytes);
  ensureByteCap("timesheet.csv", inputCsvText, maxBytes);

  const departments = loadDepartments(departmentsCsvText, "departments.csv");
  const employees = loadEmployees(employeesCsvText, "employees.csv");
  const rows = iterSourceRows(inputCsvText, maxRows, options.timesheetParse);

  type DayMap = Map<string, Segment[]>;
  const work = new Map<
    string,
    { employeeName: string; timeCardNo: string; days: DayMap }
  >();
  const errors: string[] = [];
  const unmappedEmployees = new Map<string, { count: number; firstRow: number }>();
  const unmappedDepartments = new Map<
    string,
    { job: string; location: string; count: number; firstRow: number }
  >();

  for (const row of rows) {
    try {
      validateRow(row, employees, departments);
      const em = employees[row.connecteamUserId]!;
      const dept = resolveDepartment(row.job, row.location, departments)!;
      const { start, end } = shiftStartEnd(row.shiftDate, row.startTime, row.endTime);
      const segmentBounds = breakPaidSegments(start, end, row.breakMinutes, row.rowNumber, breakPaidSplit);

      const uid = row.connecteamUserId;
      if (!work.has(uid)) {
        work.set(uid, {
          employeeName: row.employeeName.trim(),
          timeCardNo: em.timeCardNo,
          days: new Map(),
        });
      }
      const entry = work.get(uid)!;
      const dayKey = ymdKey(row.shiftDate);
      if (!entry.days.has(dayKey)) {
        entry.days.set(dayKey, []);
      }
      const segs = entry.days.get(dayKey)!;
      for (const [s, e] of segmentBounds) {
        segs.push({ start: s, finish: e, departmentId: dept });
      }
    } catch (e) {
      if (e instanceof UnmappedEmployeeError) {
        bumpAgg(unmappedEmployees, e.connecteamUserId, () => ({
          count: 1,
          firstRow: e.rowNumber,
        }));
        continue;
      }
      if (e instanceof UnmappedDepartmentError) {
        const key = departmentAggKey(e.job, e.location);
        bumpAgg(unmappedDepartments, key, () => ({
          job: e.job,
          location: e.location,
          count: 1,
          firstRow: e.rowNumber,
        }));
        continue;
      }
      if (isConversionErr(e)) {
        errors.push(e.message);
        continue;
      }
      throw e;
    }
  }

  if (unmappedEmployees.size > 0 || unmappedDepartments.size > 0 || errors.length > 0) {
    const empLines = [...unmappedEmployees.entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([id, { count, firstRow }]) => formatUnmappedEmployeeSummary(id, count, firstRow));
    const deptLines = [...unmappedDepartments.values()]
      .sort((a, b) => departmentAggKey(a.job, a.location).localeCompare(departmentAggKey(b.job, b.location)))
      .map(({ job, location, count, firstRow }) =>
        formatUnmappedDepartmentSummary(job, location, count, firstRow),
      );
    const allLines = [...empLines, ...deptLines, ...errors];
    throw new ConversionError("Conversion failed:\n" + allLines.join("\n"));
  }

  const cards: EmployeeCard[] = [];
  for (const data of work.values()) {
    const dayKeys = [...data.days.keys()].sort();
    const shiftDays: ShiftDay[] = [];
    for (const dk of dayKeys) {
      const segs = data.days.get(dk)!;
      segs.sort((a, b) => a.start.getTime() - b.start.getTime());
      shiftDays.push({ shiftDateKey: dk, segments: segs });
    }
    cards.push({
      timeCardNo: String(data.timeCardNo),
      employeeName: data.employeeName,
      shiftDays,
    });
  }

  return buildTimecardsXml(cards);
}
