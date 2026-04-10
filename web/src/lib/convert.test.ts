import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { convertFromTexts } from "./convert.js";
import { ConversionError } from "./errors.js";
import { sanitizeXml10Text } from "./xmlBuild.js";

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

  it("fails on unmapped department with message", () => {
    const csv = readFixture("unmapped_dept.csv");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    expect(() => convertFromTexts(csv, dept, emp)).toThrow(ConversionError);
    try {
      convertFromTexts(csv, dept, emp);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      expect(msg).toContain("Row 2");
      expect(msg).toContain("unmapped department");
      expect(msg).toContain("Unknown Job");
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
