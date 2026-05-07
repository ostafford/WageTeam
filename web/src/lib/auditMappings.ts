import { iterSourceRows, type IterSourceRowsOptions } from "./csvParse.js";
import { ConversionError } from "./errors.js";
import { loadDepartments, loadEmployees, resolveDepartment, type EmployeeMapping } from "./mappings.js";
import { escapeCsvField } from "./xlsxToCsv.js";

/**
 * CSV `key` for departments.csv: Job is tried before Location (same as resolveDepartment).
 * When both are non-empty and neither is in the map, adding a row for Job is the minimal fix.
 */
export function suggestedDepartmentKey(job: string, location: string): string {
  const j = job.trim();
  return j ? j : location.trim();
}

export interface UnmappedEmployeeInfo {
  connecteamUserId: string;
  displayName: string;
}

export interface UnmappedDepartmentInfo {
  job: string;
  location: string;
  /** Default CSV key for the new mapping row; user may override when both Job and Location are empty. */
  suggestedKey: string;
}

export type AuditMappingsResult =
  | { ok: true; unmappedEmployees: UnmappedEmployeeInfo[]; unmappedDepartments: UnmappedDepartmentInfo[] }
  | { ok: false; error: Error };

export type OkAudit = Extract<AuditMappingsResult, { ok: true }>;

/**
 * Scan a Connecteam timesheet against loaded mapping dicts. Does not throw for unmapped rows;
 * returns lists of unique gaps. Row parse errors return `ok: false`.
 */
export function auditTimesheetMappings(
  timesheetCsvText: string,
  departments: Record<string, string>,
  employees: Record<string, EmployeeMapping>,
  maxDataRows: number | null = null,
  parseOptions?: IterSourceRowsOptions,
): AuditMappingsResult {
  let rows: ReturnType<typeof iterSourceRows>;
  try {
    rows = iterSourceRows(timesheetCsvText, maxDataRows, parseOptions);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e : new Error(String(e)) };
  }

  const byUserId = new Map<string, string>();
  const byDeptTuple = new Map<string, UnmappedDepartmentInfo>();

  for (const row of rows) {
    if (!(row.connecteamUserId in employees) && !byUserId.has(row.connecteamUserId)) {
      byUserId.set(row.connecteamUserId, row.employeeName.trim());
    }
    if (resolveDepartment(row.job, row.location, departments) === null) {
      const tupleKey = `${row.job}\n${row.location}`;
      if (!byDeptTuple.has(tupleKey)) {
        byDeptTuple.set(tupleKey, {
          job: row.job,
          location: row.location,
          suggestedKey: suggestedDepartmentKey(row.job, row.location),
        });
      }
    }
  }

  const unmappedEmployees: UnmappedEmployeeInfo[] = [...byUserId.entries()]
    .map(([connecteamUserId, displayName]) => ({ connecteamUserId, displayName }))
    .sort((a, b) => a.connecteamUserId.localeCompare(b.connecteamUserId, undefined, { numeric: true }));

  const unmappedDepartments: UnmappedDepartmentInfo[] = [...byDeptTuple.values()].sort((a, b) => {
    const ak = a.suggestedKey || a.job + a.location;
    const bk = b.suggestedKey || b.job + b.location;
    return ak.localeCompare(bk);
  });

  return { ok: true, unmappedEmployees, unmappedDepartments };
}

function departmentsRecordToCsv(departments: Record<string, string>): string {
  const keys = Object.keys(departments).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const lines = ["key,department_id", ...keys.map((k) => `${escapeCsvField(k)},${escapeCsvField(departments[k]!)}`)];
  return lines.join("\n");
}

function employeesRecordToCsv(employees: Record<string, EmployeeMapping>): string {
  const uids = Object.keys(employees).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const lines = [
    "connecteam_user_id,time_card_no,employee_name",
    ...uids.map((uid) => {
      const em = employees[uid]!;
      const name = em.employeeNameExpected ?? "";
      return `${escapeCsvField(uid)},${escapeCsvField(em.timeCardNo)},${escapeCsvField(name)}`;
    }),
  ];
  return lines.join("\n");
}

/**
 * Apply wizard employee answers on top of base employees.csv text (no employee_name on new/changed rows unless already in base).
 */
export function mergeEmployeesMappings(
  baseEmployeesCsvText: string,
  timeCardByUserId: Record<string, string>,
): string {
  const merged = loadEmployees(baseEmployeesCsvText, "employees.csv");
  for (const [uid, rawTcn] of Object.entries(timeCardByUserId)) {
    const tcn = rawTcn.trim();
    if (!uid) {
      continue;
    }
    const prev = merged[uid];
    merged[uid] = {
      timeCardNo: tcn,
      employeeNameExpected: prev?.employeeNameExpected ?? null,
    };
  }
  return employeesRecordToCsv(merged);
}

export interface DepartmentMappingAddition {
  /** CSV `key` column (must match Job or Location text from the export after trim). */
  key: string;
  departmentId: string;
}

/**
 * Apply wizard department rows on top of base departments.csv text.
 */
export function mergeDepartmentsMappings(
  baseDepartmentsCsvText: string,
  additions: DepartmentMappingAddition[],
): string {
  const merged = loadDepartments(baseDepartmentsCsvText, "departments.csv");
  for (const { key, departmentId } of additions) {
    const k = key.trim();
    const id = departmentId.trim();
    if (!k) {
      throw new ConversionError("Department mapping key cannot be empty.");
    }
    if (!id) {
      throw new ConversionError(`Department id cannot be empty (key ${JSON.stringify(k)}).`);
    }
    merged[k] = id;
  }
  return departmentsRecordToCsv(merged);
}
