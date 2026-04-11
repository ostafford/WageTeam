import { describe, expect, it } from "vitest";
import {
  auditTimesheetMappings,
  mergeDepartmentsMappings,
  mergeEmployeesMappings,
  suggestedDepartmentKey,
} from "./auditMappings.js";
import { loadDepartments, loadEmployees } from "./mappings.js";

const deptCsv = "key,department_id\nPublic Bar,11\n";
const empCsv = "connecteam_user_id,time_card_no\n614,614\n";

describe("suggestedDepartmentKey", () => {
  it("prefers job when non-empty", () => {
    expect(suggestedDepartmentKey("Kitchen", "Site A")).toBe("Kitchen");
  });

  it("falls back to location when job empty", () => {
    expect(suggestedDepartmentKey("", "Warehouse")).toBe("Warehouse");
  });
});

describe("auditTimesheetMappings", () => {
  it("returns unmapped employee and unique department gaps", () => {
    const timesheet =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "777,Stranger,2026-01-01,09:00,10:00,0,Unknown Job,\n" +
      "777,Stranger,2026-01-02,09:00,10:00,0,Unknown Job,\n";
    const departments = loadDepartments(deptCsv, "d");
    const employees = loadEmployees(empCsv, "e");
    const r = auditTimesheetMappings(timesheet, departments, employees, null);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      return;
    }
    expect(r.unmappedEmployees).toEqual([{ connecteamUserId: "777", displayName: "Stranger" }]);
    expect(r.unmappedDepartments).toHaveLength(1);
    expect(r.unmappedDepartments[0]!.job).toBe("Unknown Job");
    expect(r.unmappedDepartments[0]!.suggestedKey).toBe("Unknown Job");
  });

  it("returns ok when timesheet fits maps", () => {
    const timesheet =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira,2026-01-01,09:00,10:00,0,Public Bar,\n";
    const departments = loadDepartments(deptCsv, "d");
    const employees = loadEmployees(empCsv, "e");
    const r = auditTimesheetMappings(timesheet, departments, employees, null);
    expect(r.ok).toBe(true);
    if (!r.ok) {
      return;
    }
    expect(r.unmappedEmployees).toHaveLength(0);
    expect(r.unmappedDepartments).toHaveLength(0);
  });

  it("returns parse error for bad csv", () => {
    const r = auditTimesheetMappings("not,a,csv\n", {}, {}, null);
    expect(r.ok).toBe(false);
  });
});

describe("merge helpers", () => {
  it("mergeEmployeesMappings adds new user without employee_name expectation", () => {
    const out = mergeEmployeesMappings(empCsv, { "777": " 900 " });
    const loaded = loadEmployees(out, "e");
    expect(loaded["777"]).toEqual({ timeCardNo: "900", employeeNameExpected: null });
    expect(loaded["614"]).toBeDefined();
  });

  it("mergeDepartmentsMappings adds key", () => {
    const out = mergeDepartmentsMappings(deptCsv, [{ key: "Unknown Job", departmentId: "99" }]);
    const loaded = loadDepartments(out, "d");
    expect(loaded["Unknown Job"]).toBe("99");
    expect(loaded["Public Bar"]).toBe("11");
  });
});
