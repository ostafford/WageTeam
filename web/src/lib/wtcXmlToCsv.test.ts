import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { departmentIdToJobKey, wtcXmlToCsv } from "./wtcXmlToCsv.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..");
const fixtures = join(repoRoot, "tests", "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(fixtures, name), "utf-8");
}

describe("departmentIdToJobKey", () => {
  it("maps department_id to a stable key", () => {
    const dept = readFixture(join("mappings", "departments.csv"));
    const inv = departmentIdToJobKey(dept);
    expect(inv["11"]).toBe("Public Bar");
    expect(inv["12"]).toBe("Kitchen");
  });
});

describe("wtcXmlToCsv", () => {
  it("exports one CSV row per ShiftHours for fixture XML", () => {
    const xml = readFixture("expected_pay_week.xml");
    const dept = readFixture(join("mappings", "departments.csv"));
    const csv = wtcXmlToCsv(xml, dept);
    const lines = csv.split("\n").filter((l) => l.length > 0);
    expect(lines.length).toBe(6);
    expect(lines[0]).toBe(
      "User ID,Employee Name,Date,Start Time,End Time,Total Break Time,Job,Location",
    );
    expect(lines[1]).toContain("614");
    expect(lines[1]).toContain("Akira Kotagama");
    expect(lines[1]).toContain("2026-03-19");
    expect(lines[1]).toContain("Public Bar");
  });

  it("rejects non-TimeCards XML", () => {
    expect(() => wtcXmlToCsv("<root/>", "key,department_id\nx,1\n")).toThrow(
      /missing TimeCards root/,
    );
  });
});
