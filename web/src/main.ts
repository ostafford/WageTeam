import "./style.css";
import {
  auditTimesheetMappings,
  mergeDepartmentsMappings,
  mergeEmployeesMappings,
  type AuditMappingsResult,
} from "./lib/auditMappings.js";
import { DEFAULT_DEPARTMENTS_CSV, DEFAULT_EMPLOYEES_CSV } from "./defaultMappings.js";
import { convertFromTexts } from "./lib/convert.js";
import { loadDepartments, loadEmployees } from "./lib/mappings.js";
import { openMappingWizard } from "./lib/mappingWizardUi.js";
import { isWtcOrXmlTimecardsFile, wtcXmlToCsv } from "./lib/wtcXmlToCsv.js";
import { isXlsxTimesheetFile, xlsxTimesheetBufferToCsvText } from "./lib/xlsxToCsv.js";
import { wireOnboardingWizard } from "./wizard/onboardingWizard.js";

type OkAudit = Extract<AuditMappingsResult, { ok: true }>;

const THEME_STORAGE_KEY = "wageteam-theme";
type ThemeChoice = "light" | "dark" | "system";

function getStoredTheme(): ThemeChoice {
  const raw = localStorage.getItem(THEME_STORAGE_KEY);
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  return "system";
}

function applyTheme(theme: ThemeChoice) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_STORAGE_KEY, theme);
}

applyTheme(getStoredTheme());

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("#app missing");
}

app.innerHTML = `
  <header class="app-header">
    <h1>WageTeam (browser)</h1>
    <div class="theme-control">
      <label for="themeSelect">Theme</label>
      <select id="themeSelect" aria-label="Color theme">
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  </header>
  <p class="note">
    Files are read <strong>only in your browser</strong> (nothing is uploaded).
    Use the <strong>guided wizard</strong> to upload a Wage Easy template plus a Connecteam timesheet, map columns, then download <strong>.wtc</strong> or <strong>.xml</strong>.
    <strong>.wtc / .xml</strong> alone still exports a best-effort <strong>.csv</strong> via quick convert below.
  </p>
  <section class="guided-wizard" aria-labelledby="wizHeading">
    <h2 id="wizHeading" class="wiz-main-title">Guided: template + timesheet</h2>
    <p class="wiz-step-label" id="wizStepLabel">Step 1 of 6</p>
    <div id="wizPanel" class="wiz-panel"></div>
    <div class="wiz-nav">
      <button type="button" id="wizPrev" class="wiz-nav-btn">Back</button>
      <button type="button" id="wizNext" class="wiz-nav-btn wiz-nav-btn--primary">Next</button>
    </div>
  </section>
  <details class="legacy-quick" id="legacyQuick">
    <summary>Single-file quick convert</summary>
    <p class="fieldset-help">
      <strong>CSV or XLSX</strong> (Connecteam-style) converts to <strong>.wtc</strong> using bundled mappings.
      <strong>.wtc or .xml</strong> (WageEasy TimeCards v2.3) exports <strong>.csv</strong>.
    </p>
    <form id="form">
      <fieldset>
        <legend>Timesheet</legend>
        <label for="file">Timesheet (CSV / XLSX) or WageEasy export (.wtc / .xml)</label>
        <input type="file" id="file" accept=".csv,.xlsx,.wtc,.xml,text/csv,text/plain,application/xml,text/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
      </fieldset>
      <fieldset>
        <legend>Break placement</legend>
        <p class="fieldset-help">
          When &quot;Total Break Time&quot; splits a shift, this controls how paid time is split around unpaid break minutes.
        </p>
        <label for="breakPaidSplit">Split mode</label>
        <select id="breakPaidSplit" aria-label="How paid time is split around unpaid break minutes">
          <option value="midpoint" selected>Midpoint (default)</option>
          <option value="late_first">Later gap (longer first paid block when paid seconds are odd)</option>
        </select>
      </fieldset>
      <button type="submit" id="submitBtn">Convert and download</button>
    </form>
  </details>
  <dialog id="mappingDialog" class="mapping-dialog" aria-labelledby="mappingDialogTitle" aria-modal="true">
    <div class="mapping-dialog-scroll">
      <h2 id="mappingDialogTitle">Finish mappings</h2>
      <p id="mappingDialogBlurb" class="dialog-intro fieldset-help"></p>
      <div id="mappingDialogTables"></div>
      <p id="wizardValidation" class="wizard-validation" role="alert" hidden></p>
      <div class="dialog-actions">
        <button type="button" id="mappingDialogCancel">Cancel</button>
        <button type="button" id="mappingDialogContinue">Continue</button>
      </div>
    </div>
  </dialog>
  <div id="loadingPanel" class="loading-panel" hidden>
    <progress id="loadingProgress" aria-label="Working"></progress>
    <p id="loadingText" class="loading-text"></p>
  </div>
  <div id="errors" class="feedback-panel feedback-panel--error" role="alert" aria-live="polite" hidden></div>
  <div id="success" class="feedback-panel feedback-panel--success" role="status" aria-live="polite" hidden></div>
`;

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsText(file, "UTF-8");
  });
}

async function readTimesheetAsCsvText(file: File): Promise<string> {
  if (isXlsxTimesheetFile(file)) {
    const buf = await file.arrayBuffer();
    return xlsxTimesheetBufferToCsvText(buf);
  }
  return readFileAsText(file);
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type SaveMode = "filePicker" | "anchor";

async function saveBlob(blob: Blob, filename: string): Promise<SaveMode> {
  const w = window as Window & {
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
  };
  if (typeof w.showSaveFilePicker !== "function") {
    downloadBlob(blob, filename);
    return "anchor";
  }
  const lower = filename.toLowerCase();
  const ext = lower.endsWith(".csv") ? ".csv" : lower.endsWith(".xml") ? ".xml" : ".wtc";
  const mime = ext === ".csv" ? "text/csv" : "application/xml";
  const desc = ext === ".csv" ? "CSV file" : ext === ".xml" ? "XML file" : "WTC file";
  try {
    const handle = await w.showSaveFilePicker!({
      suggestedName: filename,
      types: [{ description: desc, accept: { [mime]: [ext] } }],
    });
    const writable = await handle.createWritable();
    await writable.write(await blob.arrayBuffer());
    await writable.close();
    return "filePicker";
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error("Save cancelled.");
    }
    downloadBlob(blob, filename);
    return "anchor";
  }
}

function baseNameWithoutExt(file: File): string {
  const n = file.name.replace(/\.[^.\\/]+$/, "");
  return n || "wageteam_export";
}

interface TimesheetSuccessOptions {
  mergedDepartmentsCsv: string;
  mergedEmployeesCsv: string;
}

function showSuccessPanel(
  filename: string,
  saveMode: SaveMode,
  timesheetOptions?: TimesheetSuccessOptions,
): void {
  okEl.replaceChildren();
  const title = document.createElement("strong");
  title.className = "feedback-title";
  title.textContent = "Conversion complete";
  const fileLine = document.createElement("p");
  fileLine.textContent = `Output file: ${filename}`;
  const detail = document.createElement("p");
  detail.className = "feedback-detail";
  if (saveMode === "filePicker") {
    detail.textContent =
      "Your file was written to the location you chose. You can close this page or convert another file.";
  } else {
    detail.textContent =
      "Your browser should offer a download or place the file in your Downloads folder. This page cannot detect when the file has finished saving after a normal download.";
  }
  okEl.append(title, fileLine, detail);

  if (timesheetOptions !== undefined) {
    const mapIntro = document.createElement("p");
    mapIntro.className = "feedback-detail";
    mapIntro.textContent =
      "Download the mapping CSVs used for this conversion (including anything you entered in the wizard). For scripted runs, pass them to the Python CLI with --mappings.";
    const btnRow = document.createElement("div");
    btnRow.className = "success-mappings-buttons";
    const empBtn = document.createElement("button");
    empBtn.type = "button";
    empBtn.textContent = "Download employees.csv";
    empBtn.addEventListener("click", () => {
      downloadBlob(
        new Blob([timesheetOptions.mergedEmployeesCsv], { type: "text/csv;charset=utf-8" }),
        "employees.csv",
      );
    });
    const deptBtn = document.createElement("button");
    deptBtn.type = "button";
    deptBtn.textContent = "Download departments.csv";
    deptBtn.addEventListener("click", () => {
      downloadBlob(
        new Blob([timesheetOptions.mergedDepartmentsCsv], { type: "text/csv;charset=utf-8" }),
        "departments.csv",
      );
    });
    btnRow.append(empBtn, deptBtn);
    okEl.append(mapIntro, btnRow);
  }

  okEl.hidden = false;
}

const errEl = app.querySelector<HTMLDivElement>("#errors")!;
const okEl = app.querySelector<HTMLDivElement>("#success")!;
const themeSelect = app.querySelector<HTMLSelectElement>("#themeSelect")!;
const form = app.querySelector<HTMLFormElement>("#form")!;
const submitBtn = app.querySelector<HTMLButtonElement>("#submitBtn")!;
const fileInput = app.querySelector<HTMLInputElement>("#file")!;
const breakPaidSplitSelect = app.querySelector<HTMLSelectElement>("#breakPaidSplit")!;
const loadingPanel = app.querySelector<HTMLDivElement>("#loadingPanel")!;
const loadingText = app.querySelector<HTMLParagraphElement>("#loadingText")!;
const mappingDialog = app.querySelector<HTMLDialogElement>("#mappingDialog")!;

function setFormBusy(busy: boolean): void {
  form.setAttribute("aria-busy", busy ? "true" : "false");
  submitBtn.disabled = busy;
  fileInput.disabled = busy;
  breakPaidSplitSelect.disabled = busy;
}

function setLoading(visible: boolean, message = ""): void {
  loadingPanel.hidden = !visible;
  loadingText.textContent = message;
}

themeSelect.value = getStoredTheme();
themeSelect.addEventListener("change", () => {
  const v = themeSelect.value;
  if (v === "light" || v === "dark" || v === "system") {
    applyTheme(v);
  }
});

wireOnboardingWizard({
  panel: app.querySelector<HTMLDivElement>("#wizPanel")!,
  stepLabel: app.querySelector<HTMLParagraphElement>("#wizStepLabel")!,
  prevBtn: app.querySelector<HTMLButtonElement>("#wizPrev")!,
  nextBtn: app.querySelector<HTMLButtonElement>("#wizNext")!,
  errEl,
  loadingPanel,
  loadingText,
  loadingProgress: app.querySelector<HTMLProgressElement>("#loadingProgress")!,
  mappingDialog,
  breakPaidSplitSelect,
  saveBlob,
  onTimesheetConverted: (filename, saveMode, merged) => {
    okEl.replaceChildren();
    okEl.hidden = true;
    showSuccessPanel(filename, saveMode, {
      mergedDepartmentsCsv: merged.dept,
      mergedEmployeesCsv: merged.emp,
    });
  },
});

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  errEl.textContent = "";
  errEl.hidden = true;
  okEl.replaceChildren();
  okEl.hidden = true;

  const file = fileInput.files?.[0];
  if (!file) {
    errEl.textContent = "Please choose a file.";
    errEl.hidden = false;
    return;
  }

  const base = baseNameWithoutExt(file);
  setFormBusy(true);
  setLoading(true, "Reading file…");

  try {
    if (isWtcOrXmlTimecardsFile(file)) {
      const xml = await readFileAsText(file);
      setLoading(true, "Converting to CSV…");
      const csv = wtcXmlToCsv(xml, DEFAULT_DEPARTMENTS_CSV);
      const outName = `${base}.csv`;
      setLoading(true, "Saving file…");
      const mode = await saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), outName);
      setLoading(false);
      showSuccessPanel(outName, mode);
      return;
    }

    if (isXlsxTimesheetFile(file)) {
      setLoading(true, "Reading spreadsheet…");
    }
    const csvText = await readTimesheetAsCsvText(file);
    const deptCsv = DEFAULT_DEPARTMENTS_CSV;
    const empCsv = DEFAULT_EMPLOYEES_CSV;

    setLoading(true, "Checking timesheet…");
    const departments = loadDepartments(deptCsv, "departments.csv");
    const employees = loadEmployees(empCsv, "employees.csv");
    const audit = auditTimesheetMappings(csvText, departments, employees, null);
    if (!audit.ok) {
      throw audit.error;
    }

    let finalDeptCsv = deptCsv;
    let finalEmpCsv = empCsv;
    if (audit.unmappedEmployees.length > 0 || audit.unmappedDepartments.length > 0) {
      setLoading(false);
      const wizard = await openMappingWizard(audit as OkAudit, mappingDialog);
      if (wizard === null) {
        return;
      }
      finalDeptCsv = mergeDepartmentsMappings(deptCsv, wizard.departments);
      finalEmpCsv = mergeEmployeesMappings(empCsv, wizard.employees);
    }

    setLoading(true, "Building WTC…");
    const breakPaidSplit =
      breakPaidSplitSelect.value === "late_first" ? "late_first" : "midpoint";
    const xml = convertFromTexts(csvText, finalDeptCsv, finalEmpCsv, { breakPaidSplit });
    const outName = `${base}.wtc`;
    setLoading(true, "Saving file…");
    const mode = await saveBlob(new Blob([xml], { type: "application/xml;charset=utf-8" }), outName);
    setLoading(false);
    showSuccessPanel(outName, mode, {
      mergedDepartmentsCsv: finalDeptCsv,
      mergedEmployeesCsv: finalEmpCsv,
    });
  } catch (e) {
    errEl.textContent = e instanceof Error ? e.message : String(e);
    errEl.hidden = false;
    setLoading(false);
  } finally {
    setFormBusy(false);
  }
});
