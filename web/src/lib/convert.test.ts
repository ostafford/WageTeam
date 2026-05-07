import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { convertFromTexts } from "./convert.js";
import { ConversionError } from "./errors.js";
import { sanitizeXml10Text } from "./xmlBuild.js";
import { escapeCsvField, xlsxTimesheetBufferToCsvText } from "./xlsxToCsv.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..");
const fixtures = join(repoRoot, "tests", "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(fixtures, name), "utf-8");
}

describe("convertFromTexts", () => {
  it("matches Python golden XML for pay week sample", () => {
    const csv = readFixture("pay_week_sample.csv");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    const expected = readFixture("expected_pay_week.xml");
    const actual = convertFromTexts(csv, dept, emp);
    expect(actual).toBe(expected);
  });

  it("fails on employee_name mismatch with one line per affected row (parity with CLI)", () => {
    const csv = readFixture("pay_week_sample.csv");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp =
      "connecteam_user_id,time_card_no,employee_name\n" +
      "614,614,Ledger Name Only\n" +
      "1001,1001,Jane Smith\n";
    try {
      convertFromTexts(csv, dept, emp);
      expect.fail("expected ConversionError");
    } catch (e) {
      expect(e).toBeInstanceOf(ConversionError);
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("Conversion failed");
      expect(msg.split("\n").filter((line) => line.includes("employee_name mismatch")).length).toBe(2);
      expect(msg).toContain("Row 2:");
      expect(msg).toContain("Row 3:");
      expect(msg).toContain("Ledger Name Only");
      expect(msg).toContain("Akira Kotagama");
    }
  });

  it("fails on unmapped department with message", () => {
    const csv = readFixture("unmapped_dept.csv");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    expect(() => convertFromTexts(csv, dept, emp)).toThrow(ConversionError);
    try {
      convertFromTexts(csv, dept, emp);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("first at Row 2");
      expect(msg).toContain("Unmapped department");
      expect(msg).toContain("Unknown Job");
    }
  });

  it("aggregates repeated unmapped Connecteam user ids into one line", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "999,Nobody,2026-01-01,09:00,10:00,0,Public Bar,\n" +
      "999,Nobody,2026-01-02,09:00,10:00,0,Public Bar,\n";
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    try {
      convertFromTexts(csv, dept, emp);
      expect.fail("expected ConversionError");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg.split("\n").filter((line) => line.includes('"999"'))).toHaveLength(1);
      expect(msg).toContain("2 rows");
      expect(msg).toContain("first at Row 2");
    }
  });

  it("rejects when maxDataRows exceeded", () => {
    const csv = readFixture("pay_week_sample.csv");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    expect(() => convertFromTexts(csv, dept, emp, { maxDataRows: 2 })).toThrow(ConversionError);
  });

  it("rejects when maxBytesPerFile exceeded", () => {
    const csv = "x".repeat(200);
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    expect(() => convertFromTexts(csv, dept, emp, { maxBytesPerFile: 100 })).toThrow(ConversionError);
  });

  it("converts HR-style timesheet without User ID using name as timesheet key", () => {
    const csv =
      "First name,Last name,Start Date,In,Out,Title,Start - location\n" +
      "Jane,Smith,2026-03-18,09:00,12:00,Public Bar,Downtown\n";
    const dept = "key,department_id\nPublic Bar,11\n";
    const emp =
      "connecteam_user_id,time_card_no,employee_name\n" + "Jane Smith,WE42,Jane Smith\n";
    const xml = convertFromTexts(csv, dept, emp);
    expect(xml).toContain("<TimeCardNo>WE42</TimeCardNo>");
    expect(xml).toContain("<EmployeeName>Jane Smith</EmployeeName>");
  });

  it("handles XLSX with a preamble title row before headers (overview-style)", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Overview");
    ws.addRow(["Timeclock shift report overview 2026-03-30 — 2026-04-12"]);
    ws.addRow([
      "User ID",
      "Employee Name",
      "Date",
      "Start Time",
      "End Time",
      "Total Break Time",
      "Job",
      "Location",
    ]);
    ws.addRow(["614", "Akira Kotagama", "2026-03-19", "21:00", "01:15", "30", "Public Bar", ""]);
    ws.addRow(["614", "Akira Kotagama", "2026-03-20", "09:00", "12:00", "0", "Public Bar", ""]);
    ws.addRow(["1001", "Jane Smith", "2026-03-18", "09:00", "12:00", "0", "Public Bar", ""]);
    ws.addRow(["1001", "Jane Smith", "2026-03-18", "17:00", "22:00", "0", "Public Bar", ""]);
    const raw = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(raw as unknown as Uint8Array);
    const buf = u8.slice().buffer;
    const csvFromXlsx = await xlsxTimesheetBufferToCsvText(buf);
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    const expected = readFixture("expected_pay_week.xml");
    const actual = convertFromTexts(csvFromXlsx, dept, emp);
    expect(actual).toBe(expected);
  });

  it("breakPaidSplit late_first changes segment boundaries when paid seconds are odd", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira Kotagama,2026-03-20,10:00,12:00:01,1,Public Bar,\n";
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    const mid = convertFromTexts(csv, dept, emp, { breakPaidSplit: "midpoint" });
    const late = convertFromTexts(csv, dept, emp, { breakPaidSplit: "late_first" });
    expect(mid).toContain("T10:59:30");
    expect(mid).toContain("T11:00:30");
    expect(late).toContain("T10:59:31");
    expect(late).toContain("T11:00:31");
    expect(mid).not.toBe(late);
  });

  it("matches Python golden XML when timesheet is XLSX (first sheet)", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Timesheet");
    ws.addRow([
      "User ID",
      "Employee Name",
      "Date",
      "Start Time",
      "End Time",
      "Total Break Time",
      "Job",
      "Location",
    ]);
    ws.addRow(["614", "Akira Kotagama", "2026-03-19", "21:00", "01:15", "30", "Public Bar", ""]);
    ws.addRow(["614", "Akira Kotagama", "2026-03-20", "09:00", "12:00", "0", "Public Bar", ""]);
    ws.addRow(["1001", "Jane Smith", "2026-03-18", "09:00", "12:00", "0", "Public Bar", ""]);
    ws.addRow(["1001", "Jane Smith", "2026-03-18", "17:00", "22:00", "0", "Public Bar", ""]);
    const raw = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(raw as unknown as Uint8Array);
    const buf = u8.slice().buffer;
    const csvFromXlsx = await xlsxTimesheetBufferToCsvText(buf);
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    const expected = readFixture("expected_pay_week.xml");
    const actual = convertFromTexts(csvFromXlsx, dept, emp);
    expect(actual).toBe(expected);
  });
});

describe("xlsxToCsv helpers", () => {
  it("escapeCsvField quotes fields with special characters", () => {
    expect(escapeCsvField("plain")).toBe("plain");
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField("x\ny")).toBe('"x\ny"');
  });
});

describe("sanitizeXml10Text", () => {
  it("strips nul and C0 controls", () => {
    expect(sanitizeXml10Text("a\u0000b")).toBe("ab");
    expect(sanitizeXml10Text("x\u0001y")).toBe("xy");
    expect(sanitizeXml10Text("tab\tok")).toBe("tab\tok");
  });
});

describe("convertFromTexts NUL in name", () => {
  it("produces cleaned employee name in XML", () => {
    const csv =
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location\n" +
      "614,Akira\u0000Kotagama,2026-03-20,09:00,12:00,0,Public Bar,\n";
    const dept = "key,department_id\nPublic Bar,11\n";
    const emp = "connecteam_user_id,time_card_no\n614,614\n";
    const xml = convertFromTexts(csv, dept, emp);
    expect(xml).toContain("<EmployeeName>AkiraKotagama</EmployeeName>");
  });
});
