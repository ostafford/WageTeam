import "./style.css";
import { convertFromTexts } from "./lib/convert.js";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("#app missing");
}

app.innerHTML = `
  <h1>WageTeam (browser)</h1>
  <p class="note">
    Connecteam timesheet CSV plus mapping files are read <strong>only in your browser</strong>
    (via FileReader). Nothing is uploaded to a server. You download the WTC/XML file locally.
  </p>
  <form id="form">
    <fieldset>
      <legend>Files</legend>
      <label for="timesheet">Connecteam timesheet CSV</label>
      <input type="file" id="timesheet" accept=".csv,text/csv,text/plain" required />
      <label for="departments">departments.csv</label>
      <input type="file" id="departments" accept=".csv,text/csv,text/plain" required />
      <label for="employees">employees.csv</label>
      <input type="file" id="employees" accept=".csv,text/csv,text/plain" required />
    </fieldset>
    <fieldset>
      <legend>Optional limits</legend>
      <label for="maxBytes">Max bytes per file (empty = no limit)</label>
      <input type="number" id="maxBytes" min="0" step="1" placeholder="e.g. 5000000" />
      <label for="maxRows">Max data rows (empty = no limit)</label>
      <input type="number" id="maxRows" min="0" step="1" placeholder="e.g. 10000" />
    </fieldset>
    <button type="submit">Convert and download</button>
  </form>
  <div id="errors" role="alert" aria-live="polite"></div>
  <div id="success" role="status" aria-live="polite"></div>
`;

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsText(file, "UTF-8");
  });
}

function parseOptionalInt(el: HTMLInputElement): number | null {
  const v = el.value.trim();
  if (v === "") {
    return null;
  }
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

const form = app.querySelector<HTMLFormElement>("#form")!;
const errEl = app.querySelector<HTMLDivElement>("#errors")!;
const okEl = app.querySelector<HTMLDivElement>("#success")!;

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  errEl.textContent = "";
  okEl.textContent = "";

  const ts = app.querySelector<HTMLInputElement>("#timesheet")!.files?.[0];
  const dept = app.querySelector<HTMLInputElement>("#departments")!.files?.[0];
  const emp = app.querySelector<HTMLInputElement>("#employees")!.files?.[0];
  if (!ts || !dept || !emp) {
    errEl.textContent = "Please choose all three files.";
    return;
  }

  const maxBytes = parseOptionalInt(app.querySelector("#maxBytes")!);
  const maxRows = parseOptionalInt(app.querySelector("#maxRows")!);
  if (maxBytes !== null && maxBytes < 0) {
    errEl.textContent = "Max bytes must be >= 0.";
    return;
  }
  if (maxRows !== null && maxRows < 0) {
    errEl.textContent = "Max rows must be >= 0.";
    return;
  }

  try {
    const [csvText, deptText, empText] = await Promise.all([
      readFileAsText(ts),
      readFileAsText(dept),
      readFileAsText(emp),
    ]);
    const xml = convertFromTexts(csvText, deptText, empText, {
      maxBytesPerFile: maxBytes,
      maxDataRows: maxRows,
    });
    const base = ts.name.replace(/\.[^.]+$/, "") || "wageeasy_import";
    const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.wtc`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    okEl.textContent = "Download started. Check your downloads folder.";
  } catch (e) {
    errEl.textContent = e instanceof Error ? e.message : String(e);
  }
});
