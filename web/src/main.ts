import "./style.css";
import {
  auditTimesheetMappings,
  mergeDepartmentsMappings,
  mergeEmployeesMappings,
  type AuditMappingsResult,
  type DepartmentMappingAddition,
} from "./lib/auditMappings.js";
import { DEFAULT_DEPARTMENTS_CSV, DEFAULT_EMPLOYEES_CSV } from "./defaultMappings.js";
import { convertFromTexts } from "./lib/convert.js";
import { loadDepartments, loadEmployees } from "./lib/mappings.js";
import { isWtcOrXmlTimecardsFile, wtcXmlToCsv } from "./lib/wtcXmlToCsv.js";
import { isXlsxTimesheetFile, xlsxTimesheetBufferToCsvText } from "./lib/xlsxToCsv.js";

type OkAudit = Extract<AuditMappingsResult, { ok: true }>;

interface WizardResult {
  employees: Record<string, string>;
  departments: DepartmentMappingAddition[];
}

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
    <strong>CSV or XLSX</strong> (Connecteam-style timesheet; XLSX uses the first worksheet) converts to <strong>.wtc</strong>.
    The app <strong>audits</strong> your file against mapping rules; if anything is missing, you are prompted to enter WageEasy time card numbers and department ids before download.
    <strong>.wtc or .xml</strong> (WageEasy TimeCards v2.3) exports a best-effort <strong>.csv</strong> (one row per shift segment; breaks are not recovered).
    For scripted runs or CI, the <strong>Python CLI</strong> with <code>--mappings</code> is equivalent.
  </p>
  <form id="form">
    <fieldset>
      <legend>Timesheet</legend>
      <label for="file">Timesheet (CSV / XLSX) or WageEasy export (.wtc / .xml)</label>
      <input type="file" id="file" accept=".csv,.xlsx,.wtc,.xml,text/csv,text/plain,application/xml,text/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
    </fieldset>
    <details class="advanced-mappings" id="advancedMappings">
      <summary>Advanced: import existing mapping CSVs</summary>
      <p class="fieldset-help">
        Optional. When set, the audit and wizard start from these files instead of the bundled sample <code>mappings/</code> (same columns as in the repo).
      </p>
      <label for="deptCsv">departments.csv</label>
      <input type="file" id="deptCsv" accept=".csv,text/csv" />
      <label for="empCsv">employees.csv</label>
      <input type="file" id="empCsv" accept=".csv,text/csv" />
      <label for="breakPaidSplit">Break placement when &quot;Total Break Time&quot; splits a shift</label>
      <select id="breakPaidSplit" aria-label="How paid time is split around unpaid break minutes">
        <option value="midpoint" selected>Midpoint (default)</option>
        <option value="late_first">Later gap (longer first paid block when paid seconds are odd)</option>
      </select>
    </details>
    <button type="submit" id="submitBtn">Convert and download</button>
  </form>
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

/**
 * Prefer File System Access API save dialog when available so the write completes before we continue.
 * Falls back to &lt;a download&gt; when unsupported or on unexpected errors.
 */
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
  const ext = filename.toLowerCase().endsWith(".csv") ? ".csv" : ".wtc";
  const mime = ext === ".csv" ? "text/csv" : "application/xml";
  try {
    const handle = await w.showSaveFilePicker!({
      suggestedName: filename,
      types: [{ description: ext === ".csv" ? "CSV file" : "WTC file", accept: { [mime]: [ext] } }],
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
      "Download the mapping CSVs used for this conversion (including anything you entered in the wizard) to reuse next time under Advanced: import existing mapping CSVs.";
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

function buildMappingWizardTables(audit: OkAudit, container: HTMLElement): void {
  container.replaceChildren();
  if (audit.unmappedEmployees.length > 0) {
    const sec = document.createElement("section");
    sec.className = "wizard-section";
    const h = document.createElement("h3");
    h.textContent = "Employees";
    sec.appendChild(h);
    const table = document.createElement("table");
    table.className = "wizard-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const label of ["Timesheet key", "Name in file", "WageEasy time card no."]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tb = document.createElement("tbody");
    for (const row of audit.unmappedEmployees) {
      const tr = document.createElement("tr");
      const tdId = document.createElement("td");
      tdId.textContent = row.connecteamUserId;
      const tdName = document.createElement("td");
      tdName.textContent = row.displayName;
      const tdIn = document.createElement("td");
      const input = document.createElement("input");
      input.type = "text";
      input.required = true;
      input.autocomplete = "off";
      input.className = "wizard-emp-tcn";
      input.dataset.userId = row.connecteamUserId;
      input.setAttribute(
        "aria-label",
        `WageEasy time card number for timesheet key ${row.connecteamUserId}`,
      );
      tdIn.appendChild(input);
      tr.append(tdId, tdName, tdIn);
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    sec.appendChild(table);
    container.appendChild(sec);
  }
  if (audit.unmappedDepartments.length > 0) {
    const sec = document.createElement("section");
    sec.className = "wizard-section";
    const h = document.createElement("h3");
    h.textContent = "Departments";
    sec.appendChild(h);
    const table = document.createElement("table");
    table.className = "wizard-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const label of ["Job (from file)", "Location (from file)", "CSV key", "Department id"]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tb = document.createElement("tbody");
    for (const row of audit.unmappedDepartments) {
      const tr = document.createElement("tr");
      tr.className = "wizard-dept-row";
      const tdJob = document.createElement("td");
      tdJob.textContent = row.job;
      const tdLoc = document.createElement("td");
      tdLoc.textContent = row.location;
      const tdKey = document.createElement("td");
      const keyInput = document.createElement("input");
      keyInput.type = "text";
      keyInput.required = true;
      keyInput.className = "wizard-dept-key";
      keyInput.value = row.suggestedKey;
      keyInput.title =
        "Must match the Job or Location text from the export (after trim). Default follows Job-first lookup.";
      keyInput.setAttribute("aria-label", `Department CSV key for job ${row.job} / location ${row.location}`);
      tdKey.appendChild(keyInput);
      const tdId = document.createElement("td");
      const idInput = document.createElement("input");
      idInput.type = "text";
      idInput.required = true;
      idInput.className = "wizard-dept-id";
      idInput.autocomplete = "off";
      idInput.setAttribute("aria-label", `WageEasy department id for key ${row.suggestedKey}`);
      tdId.appendChild(idInput);
      tr.append(tdJob, tdLoc, tdKey, tdId);
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    sec.appendChild(table);
    container.appendChild(sec);
  }
}

function openMappingWizard(audit: OkAudit): Promise<WizardResult | null> {
  const dialog = document.querySelector<HTMLDialogElement>("#mappingDialog")!;
  const blurb = document.querySelector<HTMLParagraphElement>("#mappingDialogBlurb")!;
  const tables = document.querySelector<HTMLDivElement>("#mappingDialogTables")!;
  const validation = document.querySelector<HTMLParagraphElement>("#wizardValidation")!;
  const cancelBtn = document.querySelector<HTMLButtonElement>("#mappingDialogCancel")!;
  const continueBtn = document.querySelector<HTMLButtonElement>("#mappingDialogContinue")!;

  const nEmp = audit.unmappedEmployees.length;
  const nDept = audit.unmappedDepartments.length;
  const parts: string[] = [];
  parts.push(
    `This timesheet needs ${nEmp} employee mapping${nEmp === 1 ? "" : "s"} and ${nDept} department mapping${nDept === 1 ? "" : "s"}. Fill every field, then Continue.`,
  );
  if (nEmp > 0) {
    parts.push(
      "For employees: the first column is the timesheet key (Connecteam user id when present, or the full name when the file had no User ID column). Enter the WageEasy time card number for each person so the output matches payroll.",
    );
  }
  blurb.textContent = parts.join(" ");

  buildMappingWizardTables(audit, tables);
  validation.hidden = true;
  validation.textContent = "";

  return new Promise((resolve) => {
    let settled = false;

    function finish(v: WizardResult | null): void {
      if (settled) {
        return;
      }
      settled = true;
      cancelBtn.removeEventListener("click", onCancel);
      continueBtn.removeEventListener("click", onContinue);
      dialog.removeEventListener("close", onDialogClose);
      resolve(v);
    }

    function onDialogClose(): void {
      finish(null);
    }

    function onCancel(): void {
      dialog.close();
    }

    function onContinue(): void {
      validation.hidden = true;
      validation.textContent = "";

      const employees: Record<string, string> = {};
      for (const inp of tables.querySelectorAll<HTMLInputElement>("input.wizard-emp-tcn")) {
        const uid = inp.dataset.userId ?? "";
        const v = inp.value.trim();
        if (!uid || !v) {
          validation.textContent = "Please fill every WageEasy time card number.";
          validation.hidden = false;
          inp.focus();
          return;
        }
        employees[uid] = v;
      }

      const departments: DepartmentMappingAddition[] = [];
      for (const tr of tables.querySelectorAll<HTMLTableRowElement>("tr.wizard-dept-row")) {
        const keyIn = tr.querySelector<HTMLInputElement>("input.wizard-dept-key");
        const idIn = tr.querySelector<HTMLInputElement>("input.wizard-dept-id");
        const key = keyIn?.value.trim() ?? "";
        const depId = idIn?.value.trim() ?? "";
        if (!key || !depId) {
          validation.textContent = "Please fill every department CSV key and department id.";
          validation.hidden = false;
          (key ? idIn : keyIn)?.focus();
          return;
        }
        departments.push({ key, departmentId: depId });
      }

      finish({ employees, departments });
      dialog.close();
    }

    cancelBtn.addEventListener("click", onCancel);
    continueBtn.addEventListener("click", onContinue);
    dialog.addEventListener("close", onDialogClose);
    dialog.showModal();
    tables.querySelector<HTMLInputElement>("input.wizard-emp-tcn, input.wizard-dept-key, input.wizard-dept-id")?.focus();
  });
}

const form = app.querySelector<HTMLFormElement>("#form")!;
const errEl = app.querySelector<HTMLDivElement>("#errors")!;
const okEl = app.querySelector<HTMLDivElement>("#success")!;
const themeSelect = app.querySelector<HTMLSelectElement>("#themeSelect")!;
const submitBtn = app.querySelector<HTMLButtonElement>("#submitBtn")!;
const fileInput = app.querySelector<HTMLInputElement>("#file")!;
const deptCsvInput = app.querySelector<HTMLInputElement>("#deptCsv")!;
const empCsvInput = app.querySelector<HTMLInputElement>("#empCsv")!;
const loadingPanel = app.querySelector<HTMLDivElement>("#loadingPanel")!;
const loadingText = app.querySelector<HTMLParagraphElement>("#loadingText")!;

function setFormBusy(busy: boolean): void {
  form.setAttribute("aria-busy", busy ? "true" : "false");
  submitBtn.disabled = busy;
  fileInput.disabled = busy;
  deptCsvInput.disabled = busy;
  empCsvInput.disabled = busy;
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
    const deptCsv =
      deptCsvInput.files?.[0] != null ? await readFileAsText(deptCsvInput.files[0]) : DEFAULT_DEPARTMENTS_CSV;
    const empCsv =
      empCsvInput.files?.[0] != null ? await readFileAsText(empCsvInput.files[0]) : DEFAULT_EMPLOYEES_CSV;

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
      const wizard = await openMappingWizard(audit);
      if (wizard === null) {
        return;
      }
      finalDeptCsv = mergeDepartmentsMappings(deptCsv, wizard.departments);
      finalEmpCsv = mergeEmployeesMappings(empCsv, wizard.employees);
    }

    setLoading(true, "Building WTC…");
    const breakPaidSplitEl = document.querySelector<HTMLSelectElement>("#breakPaidSplit");
    const breakPaidSplit =
      breakPaidSplitEl?.value === "late_first" ? "late_first" : "midpoint";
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
