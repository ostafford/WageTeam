import type { DepartmentMappingAddition, OkAudit } from "./auditMappings.js";

export interface WizardResult {
  employees: Record<string, string>;
  departments: DepartmentMappingAddition[];
}

export interface MappingWizardPrefills {
  /** Connecteam timesheet key → WageEasy time card number */
  employeeTimeCards?: Record<string, string>;
  /** `job\\nlocation` tuple key → WageEasy department id */
  departmentIds?: Record<string, string>;
}

function deptTupleKey(job: string, location: string): string {
  return `${job}\n${location}`;
}

export function buildMappingWizardTables(
  audit: OkAudit,
  container: HTMLElement,
  prefills?: MappingWizardPrefills,
): void {
  container.replaceChildren();
  const empPref = prefills?.employeeTimeCards ?? {};
  const deptPref = prefills?.departmentIds ?? {};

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
      const pv = empPref[row.connecteamUserId];
      if (pv) {
        input.value = pv;
      }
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
      const dk = deptTupleKey(row.job, row.location);
      const depPv = deptPref[dk];
      if (depPv) {
        idInput.value = depPv;
      }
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

/**
 * Modal wizard for unmapped employees / departments (used from onboarding and legacy flow).
 */
export function openMappingWizard(
  audit: OkAudit,
  dialog: HTMLDialogElement,
  prefills?: MappingWizardPrefills,
): Promise<WizardResult | null> {
  const blurb = dialog.querySelector<HTMLParagraphElement>("#mappingDialogBlurb")!;
  const tables = dialog.querySelector<HTMLDivElement>("#mappingDialogTables")!;
  const validation = dialog.querySelector<HTMLParagraphElement>("#wizardValidation")!;
  const cancelBtn = dialog.querySelector<HTMLButtonElement>("#mappingDialogCancel")!;
  const continueBtn = dialog.querySelector<HTMLButtonElement>("#mappingDialogContinue")!;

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

  buildMappingWizardTables(audit, tables, prefills);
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
