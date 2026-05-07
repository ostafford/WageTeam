import {
  auditTimesheetMappings,
  mergeDepartmentsMappings,
  mergeEmployeesMappings,
} from "../lib/auditMappings.js";
import { employeePrefillsFromTemplate, singleTemplateDepartmentId } from "../lib/bootstrapFromTemplate.js";
import { DEFAULT_DEPARTMENTS_CSV, DEFAULT_EMPLOYEES_CSV } from "../defaultMappings.js";
import type { BreakPaidSplit } from "../lib/breakSplit.js";
import {
  buildExplicitTimesheetHeaderMap,
  buildHeaderMapFromFieldnames,
  getTimesheetHeaderFieldnames,
  validateTimesheetHeaderMap,
  type TimesheetHeaderMap,
} from "../lib/csvParse.js";
import { loadDepartments, loadEmployees } from "../lib/mappings.js";
import { openMappingWizard } from "../lib/mappingWizardUi.js";
import { parseTimeCardsTemplate, type TemplateContext } from "../lib/templateContext.js";
import { isWtcOrXmlTimecardsFile } from "../lib/wtcXmlToCsv.js";
import { isXlsxTimesheetFile, xlsxTimesheetBufferToCsvText } from "../lib/xlsxToCsv.js";
import type { IterSourceRowsOptions } from "../lib/csvParse.js";

type OkAudit = import("../lib/auditMappings.js").OkAudit;

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsText(file, "UTF-8");
  });
}

function baseNameWithoutExt(file: File): string {
  const n = file.name.replace(/\.[^.\\/]+$/, "");
  return n || "wageteam_export";
}

export interface OnboardingWizardElements {
  panel: HTMLElement;
  stepLabel: HTMLElement;
  prevBtn: HTMLButtonElement;
  nextBtn: HTMLButtonElement;
  errEl: HTMLElement;
  loadingPanel: HTMLElement;
  loadingText: HTMLElement;
  loadingProgress: HTMLProgressElement;
  mappingDialog: HTMLDialogElement;
  breakPaidSplitSelect: HTMLSelectElement;
  /** Called with (blob, filename) when user saves from step 6 */
  saveBlob: (blob: Blob, filename: string) => Promise<"filePicker" | "anchor">;
  /** Optional: show success like legacy flow */
  onTimesheetConverted?: (filename: string, saveMode: "filePicker" | "anchor", merged: { dept: string; emp: string }) => void;
}

type StepNum = 1 | 2 | 3 | 4 | 5 | 6;

interface WizardState {
  step: StepNum;
  templateFile: File | null;
  templateXml: string | null;
  templateCtx: TemplateContext | null;
  timesheetFile: File | null;
  timesheetCsv: string | null;
  fieldnames: string[];
  /** Explicit map for Connecteam parse */
  headerMap: TimesheetHeaderMap | null;
  timesheetParse: IterSourceRowsOptions;
  mergedDeptCsv: string;
  mergedEmpCsv: string;
  outputXml: string | null;
  outputBase: string;
  outExt: "wtc" | "xml";
}

function deptPrefillMapForAudit(ctx: TemplateContext | null, audit: OkAudit): Record<string, string> {
  const single = ctx ? singleTemplateDepartmentId(ctx) : null;
  if (!single) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const row of audit.unmappedDepartments) {
    out[`${row.job}\n${row.location}`] = single;
  }
  return out;
}

export function wireOnboardingWizard(host: OnboardingWizardElements): void {
  const st: WizardState = {
    step: 1,
    templateFile: null,
    templateXml: null,
    templateCtx: null,
    timesheetFile: null,
    timesheetCsv: null,
    fieldnames: [],
    headerMap: null,
    timesheetParse: {},
    mergedDeptCsv: DEFAULT_DEPARTMENTS_CSV,
    mergedEmpCsv: DEFAULT_EMPLOYEES_CSV,
    outputXml: null,
    outputBase: "wageteam_export",
    outExt: "wtc",
  };

  const {
    panel,
    stepLabel,
    prevBtn,
    nextBtn,
    errEl,
    loadingPanel,
    loadingText,
    loadingProgress,
    mappingDialog,
    breakPaidSplitSelect,
  } = host;

  function showErr(msg: string): void {
    errEl.textContent = msg;
    errEl.hidden = false;
  }

  function clearErr(): void {
    errEl.textContent = "";
    errEl.hidden = true;
  }

  function setLoading(visible: boolean, message = "", progress: number | null = null): void {
    loadingPanel.hidden = !visible;
    loadingText.textContent = message;
    if (progress === null) {
      loadingProgress.removeAttribute("value");
      loadingProgress.removeAttribute("max");
    } else {
      loadingProgress.max = 100;
      loadingProgress.value = progress;
    }
  }

  function colOptions(selected: string): string {
    const opts = ['<option value="">(none)</option>'];
    for (const h of st.fieldnames) {
      const sel = h === selected ? " selected" : "";
      opts.push(`<option value="${escapeAttr(h)}"${sel}>${escapeHtml(h)}</option>`);
    }
    return opts.join("");
  }

  function escapeAttr(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function escapeHtml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function render(): void {
    clearErr();
    stepLabel.textContent = `Step ${st.step} of 6`;
    if (st.step !== 5) {
      nextBtn.hidden = false;
    }
    if (st.step === 4) {
      nextBtn.textContent = "Convert";
    } else if (st.step === 6) {
      nextBtn.textContent = "Start over";
    } else if (st.step !== 5) {
      nextBtn.textContent = "Next";
    }

    if (st.step === 1) {
      prevBtn.disabled = true;
      nextBtn.disabled = !st.templateCtx;
      panel.innerHTML = `
        <h2 class="wiz-title">Wage Easy template</h2>
        <p class="fieldset-help">Upload a WageEasy TimeCards file (<code>.wtc</code> or <code>.xml</code>, version 2.3). It is used to validate structure and to suggest employee time card numbers and department ids.</p>
        <label for="wizTemplateFile">Template file</label>
        <input type="file" id="wizTemplateFile" accept=".wtc,.xml,application/xml,text/xml" />
        <div id="wizTemplateSummary" class="wiz-summary" hidden></div>
      `;
      const inp = panel.querySelector<HTMLInputElement>("#wizTemplateFile")!;
      inp.addEventListener("change", async () => {
        const f = inp.files?.[0];
        st.templateFile = f ?? null;
        st.templateCtx = null;
        st.templateXml = null;
        const sum = panel.querySelector<HTMLDivElement>("#wizTemplateSummary")!;
        sum.hidden = true;
        nextBtn.disabled = true;
        if (!f || !isWtcOrXmlTimecardsFile(f)) {
          if (f) {
            showErr("Choose a WageEasy .wtc or .xml TimeCards file.");
          }
          return;
        }
        try {
          const xml = await readFileAsText(f);
          st.templateXml = xml;
          st.templateCtx = parseTimeCardsTemplate(xml);
          sum.hidden = false;
          sum.innerHTML = `<strong>OK:</strong> ${st.templateCtx.employees.length} employee card(s), ${st.templateCtx.departmentIds.length} distinct department id(s) in template.`;
          nextBtn.disabled = false;
          clearErr();
        } catch (e) {
          showErr(e instanceof Error ? e.message : String(e));
        }
      });
      return;
    }

    prevBtn.disabled = false;

    if (st.step === 2) {
      nextBtn.disabled = !st.timesheetCsv;
      panel.innerHTML = `
        <h2 class="wiz-title">Connecteam timesheet</h2>
        <p class="fieldset-help">Upload <code>.csv</code> or <code>.xlsx</code> (first worksheet).</p>
        <label for="wizTimesheetFile">Timesheet</label>
        <input type="file" id="wizTimesheetFile" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
        <div id="wizTsSummary" class="wiz-summary" hidden></div>
      `;
      const inp = panel.querySelector<HTMLInputElement>("#wizTimesheetFile")!;
      inp.addEventListener("change", async () => {
        const f = inp.files?.[0];
        st.timesheetFile = f ?? null;
        st.timesheetCsv = null;
        st.fieldnames = [];
        const sum = panel.querySelector<HTMLDivElement>("#wizTsSummary")!;
        sum.hidden = true;
        nextBtn.disabled = true;
        if (!f) {
          return;
        }
        try {
          const csv = isXlsxTimesheetFile(f)
            ? await xlsxTimesheetBufferToCsvText(await f.arrayBuffer())
            : await readFileAsText(f);
          st.timesheetCsv = csv;
          st.fieldnames = getTimesheetHeaderFieldnames(csv);
          st.outputBase = baseNameWithoutExt(f);
          sum.hidden = false;
          sum.innerHTML = `<strong>Loaded:</strong> ${st.fieldnames.length} column(s). First row headers: ${escapeHtml(st.fieldnames.slice(0, 8).join(", "))}${st.fieldnames.length > 8 ? "…" : ""}`;
          nextBtn.disabled = false;
          clearErr();
        } catch (e) {
          showErr(e instanceof Error ? e.message : String(e));
        }
      });
      return;
    }

    if (st.step === 3) {
      nextBtn.disabled = false;
      const auto = buildHeaderMapFromFieldnames(st.fieldnames);
      const opt = (key: keyof TimesheetHeaderMap, label: string, required: boolean) => {
        const cur = auto[key] ?? "";
        const mark = required ? " *" : "";
        return `<label for="col_${String(key)}">${label}${mark}</label><select id="col_${String(key)}" class="wiz-col-select" data-canonical="${String(key)}">${colOptions(cur)}</select>`;
      };
      panel.innerHTML = `
        <h2 class="wiz-title">Map columns</h2>
        <p class="fieldset-help">Map each required field to a column from your timesheet. Optional fields can stay &quot;(none)&quot;.</p>
        <fieldset class="wiz-fieldset">
          <legend>Name columns</legend>
          <label><input type="radio" name="wizNameMode" value="single" checked /> Single &quot;employee name&quot; column</label>
          <label><input type="radio" name="wizNameMode" value="composite" /> Separate first and last name</label>
        </fieldset>
        <div id="wizNameSingle">${opt("employee_name", "Employee name column", true)}</div>
        <div id="wizNameComposite" hidden>
          ${opt("first_name", "First name", true)}
          ${opt("last_name", "Last name", true)}
        </div>
        ${opt("shift_date", "Shift / work date", true)}
        ${opt("start_time", "Start time", true)}
        ${opt("end_time", "End time", true)}
        ${opt("user_id", "User / employee id (optional)", false)}
        ${opt("break_minutes", "Break minutes (optional)", false)}
        ${opt("job", "Job / title (optional)", false)}
        ${opt("location", "Location / site (optional)", false)}
      `;
      const modeSingle = panel.querySelector<HTMLInputElement>('input[name="wizNameMode"][value="single"]')!;
      const modeComp = panel.querySelector<HTMLInputElement>('input[name="wizNameMode"][value="composite"]')!;
      const ns = panel.querySelector<HTMLDivElement>("#wizNameSingle")!;
      const nc = panel.querySelector<HTMLDivElement>("#wizNameComposite")!;
      function syncNameMode(): void {
        const comp = modeComp.checked;
        ns.hidden = comp;
        nc.hidden = !comp;
        for (const el of ns.querySelectorAll("select")) {
          el.toggleAttribute("disabled", comp);
        }
        for (const el of nc.querySelectorAll("select")) {
          el.toggleAttribute("disabled", !comp);
        }
      }
      modeSingle.addEventListener("change", syncNameMode);
      modeComp.addEventListener("change", syncNameMode);
      return;
    }

    if (st.step === 4) {
      nextBtn.disabled = false;
      const rows = Object.entries(st.headerMap ?? {})
        .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
        .join("");
      panel.innerHTML = `
        <h2 class="wiz-title">Summary</h2>
        <p><strong>Template:</strong> ${escapeHtml(st.templateFile?.name ?? "")}</p>
        <p><strong>Timesheet:</strong> ${escapeHtml(st.timesheetFile?.name ?? "")}</p>
        <p><strong>Break split:</strong> ${escapeHtml(breakPaidSplitSelect.value === "late_first" ? "Later gap" : "Midpoint")}</p>
        <table class="wizard-table"><thead><tr><th>Field</th><th>Column</th></tr></thead><tbody>${rows}</tbody></table>
      `;
      return;
    }

    if (st.step === 5) {
      prevBtn.disabled = true;
      nextBtn.hidden = true;
      panel.innerHTML = `<h2 class="wiz-title">Converting</h2><p class="fieldset-help">Building WageEasy XML in the background…</p>`;
      void runConvertInWorker();
      return;
    }

    if (st.step === 6) {
      prevBtn.disabled = true;
      nextBtn.hidden = false;
      nextBtn.textContent = "Start over";
      const extSel =
        st.outExt === "xml"
          ? '<option value="wtc">.wtc</option><option value="xml" selected>.xml</option>'
          : '<option value="wtc" selected>.wtc</option><option value="xml">.xml</option>';
      panel.innerHTML = `
        <h2 class="wiz-title">Download</h2>
        <p class="fieldset-help">Your file is ready.</p>
        <label for="wizOutExt">File type</label>
        <select id="wizOutExt">${extSel}</select>
        <p><button type="button" id="wizDownload" class="wiz-primary-btn">Save file…</button></p>
      `;
      panel.querySelector<HTMLSelectElement>("#wizOutExt")!.addEventListener("change", (e) => {
        st.outExt = (e.target as HTMLSelectElement).value === "xml" ? "xml" : "wtc";
      });
      panel.querySelector<HTMLButtonElement>("#wizDownload")!.addEventListener("click", async () => {
        if (!st.outputXml) {
          return;
        }
        const ext = st.outExt;
        const name = `${st.outputBase}.${ext}`;
        try {
          setLoading(true, "Saving…", 95);
          const mode = await host.saveBlob(
            new Blob([st.outputXml], { type: "application/xml;charset=utf-8" }),
            name,
          );
          setLoading(false);
          host.onTimesheetConverted?.(name, mode, { dept: st.mergedDeptCsv, emp: st.mergedEmpCsv });
        } catch (e) {
          setLoading(false);
          showErr(e instanceof Error ? e.message : String(e));
        }
      });
    }
  }

  async function runConvertInWorker(): Promise<void> {
    if (!st.timesheetCsv || !st.headerMap) {
      showErr("Missing timesheet or column map.");
      return;
    }
    clearErr();
    setLoading(true, "Starting conversion…", 10);
    const breakPaidSplit: BreakPaidSplit =
      breakPaidSplitSelect.value === "late_first" ? "late_first" : "midpoint";

    const WorkerCtor = Worker;
    const workerUrl = new URL("../convertWorker.ts", import.meta.url);
    const worker = new WorkerCtor(workerUrl, { type: "module" });
    worker.onmessage = (ev: MessageEvent) => {
      const d = ev.data as { type: string; message?: string; percent?: number; xml?: string };
      if (d.type === "progress") {
        setLoading(true, d.message ?? "Working…", d.percent ?? null);
      } else if (d.type === "done" && typeof d.xml === "string") {
        worker.terminate();
        setLoading(false);
        st.outputXml = d.xml;
        st.step = 6;
        nextBtn.hidden = false;
        prevBtn.disabled = true;
        render();
      } else if (d.type === "error") {
        worker.terminate();
        setLoading(false);
        showErr(d.message ?? "Conversion failed.");
        st.step = 4;
        nextBtn.hidden = false;
        prevBtn.disabled = false;
        render();
      }
    };
    worker.postMessage({
      timesheetCsvText: st.timesheetCsv,
      departmentsCsvText: st.mergedDeptCsv,
      employeesCsvText: st.mergedEmpCsv,
      breakPaidSplit,
      timesheetParse: st.timesheetParse,
    });
  }

  function readColumnForm(): TimesheetHeaderMap | null {
    const mode = panel.querySelector<HTMLInputElement>('input[name="wizNameMode"]:checked')?.value ?? "single";
    const g = (id: string): string => panel.querySelector<HTMLSelectElement>(`#${id}`)?.value ?? "";
    const map = buildExplicitTimesheetHeaderMap({
      fieldnames: st.fieldnames,
      shift_date: g("col_shift_date"),
      start_time: g("col_start_time"),
      end_time: g("col_end_time"),
      nameMode: mode === "composite" ? "composite" : "single",
      employee_name: g("col_employee_name"),
      first_name: g("col_first_name"),
      last_name: g("col_last_name"),
      user_id: g("col_user_id"),
      break_minutes: g("col_break_minutes"),
      job: g("col_job"),
      location: g("col_location"),
    });
    const errs = validateTimesheetHeaderMap(map, st.fieldnames);
    if (errs.length) {
      showErr(errs.join("; "));
      return null;
    }
    return map;
  }

  async function handleNext(): Promise<void> {
    if (st.step === 1) {
      st.step = 2;
      render();
      return;
    }
    if (st.step === 2) {
      if (!st.timesheetCsv) {
        showErr("Upload a timesheet first.");
        return;
      }
      st.step = 3;
      render();
      return;
    }
    if (st.step === 3) {
      const hm = readColumnForm();
      if (!hm) {
        return;
      }
      const csvText = st.timesheetCsv;
      if (!csvText) {
        showErr("Missing timesheet data.");
        return;
      }
      st.headerMap = hm;
      st.timesheetParse = { headerMap: hm };

      const departments = loadDepartments(DEFAULT_DEPARTMENTS_CSV, "departments.csv");
      const employees = loadEmployees(DEFAULT_EMPLOYEES_CSV, "employees.csv");
      const audit = auditTimesheetMappings(
        csvText,
        departments,
        employees,
        null,
        st.timesheetParse,
      );
      if (!audit.ok) {
        showErr(audit.error.message);
        return;
      }

      let deptCsv = DEFAULT_DEPARTMENTS_CSV;
      let empCsv = DEFAULT_EMPLOYEES_CSV;

      if (audit.unmappedEmployees.length > 0 || audit.unmappedDepartments.length > 0) {
        const empPre = st.templateCtx ? employeePrefillsFromTemplate(audit.unmappedEmployees, st.templateCtx) : {};
        const depSingle = st.templateCtx ? singleTemplateDepartmentId(st.templateCtx) : null;
        const depPre = depSingle ? deptPrefillMapForAudit(st.templateCtx, audit) : {};
        setLoading(false);
        const w = await openMappingWizard(audit, mappingDialog, {
          employeeTimeCards: empPre,
          departmentIds: depPre,
        });
        if (w === null) {
          return;
        }
        deptCsv = mergeDepartmentsMappings(deptCsv, w.departments);
        empCsv = mergeEmployeesMappings(empCsv, w.employees);
      }

      st.mergedDeptCsv = deptCsv;
      st.mergedEmpCsv = empCsv;
      st.step = 4;
      render();
      return;
    }
    if (st.step === 4) {
      st.step = 5;
      render();
      return;
    }
    if (st.step === 6) {
      st.step = 1;
      st.templateFile = null;
      st.templateXml = null;
      st.templateCtx = null;
      st.timesheetFile = null;
      st.timesheetCsv = null;
      st.fieldnames = [];
      st.headerMap = null;
      st.timesheetParse = {};
      st.mergedDeptCsv = DEFAULT_DEPARTMENTS_CSV;
      st.mergedEmpCsv = DEFAULT_EMPLOYEES_CSV;
      st.outputXml = null;
      nextBtn.hidden = false;
      render();
    }
  }

  function handlePrev(): void {
    if (st.step <= 1) {
      return;
    }
    if (st.step === 5 || st.step === 6) {
      return;
    }
    st.step = (st.step - 1) as StepNum;
    render();
  }

  nextBtn.addEventListener("click", () => void handleNext());
  prevBtn.addEventListener("click", handlePrev);

  render();
}
