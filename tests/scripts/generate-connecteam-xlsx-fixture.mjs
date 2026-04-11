/**
 * Writes a minimal Connecteam-style .xlsx (title row + header + one data row) for tests.
 * Run from repo root: npm run generate:fixture-xlsx
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..");
const excelMain = join(repoRoot, "web", "node_modules", "exceljs", "excel.js");
const ExcelJS = (await import(pathToFileURL(excelMain).href)).default;

const fixturePath = join(repoRoot, "tests", "fixtures", "connecteam_style_timesheet.xlsx");

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Timesheet");
ws.addRow(["Demo Corp — Timeclock shifts (sanitized fixture)"]);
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
ws.addRow(["614", "Akira Kotagama", "2026-03-20", "09:00", "12:00", "0", "Public Bar", ""]);

const buf = await wb.xlsx.writeBuffer();
await mkdir(dirname(fixturePath), { recursive: true });
await writeFile(fixturePath, Buffer.from(buf));
console.log("Wrote", fixturePath);
