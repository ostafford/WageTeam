import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { cellPlainTextForTimesheet, xlsxTimesheetBufferToCsvText } from "./xlsxToCsv.js";
import { convertFromTexts } from "./convert.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..", "..");
const fixtures = join(repoRoot, "tests", "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(fixtures, name), "utf-8");
}

describe("cellPlainTextForTimesheet", () => {
  it("formats Excel day serial for Start Date (empty or raw serial text)", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("S");
    ws.getCell(1, 3).value = "Start Date";
    ws.getCell(2, 3).value = 44927;
    const raw = await wb.xlsx.writeBuffer();
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(raw);
    const cell = wb2.getWorksheet("S")!.getRow(2).getCell(3);
    expect(cellPlainTextForTimesheet(cell, "start date")).toBe("2023-01-01");
  });

  it("formats time fraction for In column when text is empty", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("S");
    ws.getCell(1, 1).value = "In";
    ws.getCell(2, 1).value = 0.375;
    const raw = await wb.xlsx.writeBuffer();
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(raw);
    const cell = wb2.getWorksheet("S")!.getRow(2).getCell(1);
    const plain = cellPlainTextForTimesheet(cell, "in");
    const t = (cell.text ?? "").trim();
    expect(plain).toBe(t || "09:00");
  });
});

describe("connecteam_style_timesheet.xlsx fixture", () => {
  it("finds header after title row and converts with bundled mappings", async () => {
    const buf = readFileSync(join(fixtures, "connecteam_style_timesheet.xlsx"));
    const csv = await xlsxTimesheetBufferToCsvText(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    expect(csv.toLowerCase()).toContain("user id");
    expect(csv).toContain("2026-03-20");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp = readFixture(join("mappings", "employees.csv"));
    const xml = convertFromTexts(csv, dept, emp);
    expect(xml).toContain("<TimeCardNo>614</TimeCardNo>");
    expect(xml).toContain("2026-03-20T09:00:00");
    expect(xml).toContain("2026-03-20T12:00:00");
  });
});

describe("xlsxTimesheetBufferToCsvText date fallbacks", () => {
  it("produces parseable Start Date for HR-style sheet with numeric date cell", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("T");
    ws.addRow(["First name", "Last name", "Start Date", "In", "Out", "Title", "Start - location"]);
    ws.addRow(["Jane", "Smith", 44927, "09:00", "17:00", "Public Bar", ""]);
    const raw = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(raw as unknown as Uint8Array);
    const csv = await xlsxTimesheetBufferToCsvText(u8.slice().buffer);
    expect(csv).toContain("2023-01-01");
    const dept = readFixture(join("mappings", "departments.csv"));
    const emp =
      "connecteam_user_id,time_card_no,employee_name\n" + "Jane Smith,99,Jane Smith\n";
    const xml = convertFromTexts(csv, dept, emp);
    expect(xml).toContain("<TimeCardNo>99</TimeCardNo>");
  });
});
