# WageTeam

Python middleware: **Connecteam** timesheet CSV → **WageEasy** WTC XML (`TimeCards` version 2.3).

## Requirements

- Python 3.9+

## Install

```bash
pip install pytest   # optional, for tests
```

Run from the repo root with `PYTHONPATH=src`, or install with a recent `pip` that supports PEP 660 editable installs:

```bash
pip install -e ".[dev]"
```

## Usage

```bash
PYTHONPATH=src python -m wage_team.cli \
  --input path/to/connecteam_export.csv \
  --mappings mappings/ \
  --output wageeasy_import.xml
```

Optional: `--max-bytes-per-file N`, `--max-data-rows N`, and `--break-paid-split midpoint|late_first` (see Behaviour).

After install, the console entry point `connecteam-to-wageeasy` is available with the same flags.

The written file is UTF-8 XML (TimeCards v2.3); use a `.wtc` extension on `--output` if your payroll workflow expects that filename instead of `.xml`.

## Browser app (TypeScript, local-only)

The [`web/`](web/) package is a static **Vite** site: conversion runs **entirely in the user’s browser** (FileReader + the same rules as the Python tool). **No files are uploaded** to GitHub or any other server unless you add analytics or APIs yourself.

The browser UI is **wizard-first** for Connecteam → WageEasy:

- **CSV or XLSX** Connecteam-style timesheet → **`.wtc`** (TimeCards v2.3 XML). XLSX uses the **first worksheet only**; the importer **scans the first 50 rows** for a recognizable Connecteam header row (e.g. overview exports with a **title row** above the column headers). The **Python CLI** reads **CSV only**—use the browser for XLSX, or export CSV from Connecteam. After submit, the app **audits** the file against mapping rules. If any Connecteam user ID or Job/Location is missing from the current maps, a **dialog** collects WageEasy **time card numbers** and **department ids**; then conversion runs in the browser (nothing is uploaded).
- **Defaults:** The build embeds the **sample** [`mappings/departments.csv`](mappings/departments.csv) and [`mappings/employees.csv`](mappings/employees.csv) (demo data). The browser always starts from those embedded maps; use the **Python CLI** with `--mappings` when you need to load your own mapping CSVs from disk for scripted or repeatable runs. After a browser conversion you can still **download** the merged mapping CSVs from the success panel to edit and reuse with the CLI.
- **`.wtc` or `.xml`** WageEasy TimeCards export → best-effort **`.csv`**: one row per `<ShiftHours>` segment, **break minutes are always 0**, and the **User ID** column is the **time card number** (Connecteam user id is not stored in WTC). The **Job** column is filled from the inverse of the bundled department map when the department id matches.

Optional byte/row limits exist only on the **CLI**, not in the browser form.

### Develop and test

From the **repository root** (after installing web deps once):

```bash
npm run install:web
npm run dev
```

Or from [`web/`](web/):

```bash
cd web
npm install
npm run dev
```

```bash
cd web
npm test
npm run build
```

From the root you can also run `npm run test:web` and `npm run build:web`.

Vitest compares output to [`tests/fixtures/expected_pay_week.xml`](tests/fixtures/expected_pay_week.xml) for parity with the CLI.

## Accuracy and validation

Stakeholders sometimes ask for “99% accurate” conversion. That phrase is ambiguous; agree on which dimension you are measuring:

| Dimension | What WageTeam guarantees | How to validate |
|-----------|-------------------------|------------------|
| **Import / structure** | UTF-8 `TimeCards` XML version **2.3** with expected elements (`TimeCard`, `Shift`, `ShiftHours`, `TotalHours`). | Import the generated `.wtc` / `.xml` in WageEasy (or your UAT company) and confirm the importer accepts the file. |
| **Worked hours (totals)** | For each source row, segment lengths sum to **clock wall minus unpaid break minutes** (when break is valid). `<TotalHours>` per employee matches the sum of all that employee’s segments. | Spot-check a few employees against Connecteam totals for the same pay window. |
| **Payroll dollars / awards** | **Not** modeled here. WageEasy applies tax, super, award interpretation, rounding, and costing after import ([Access WageEasy](https://www.theaccessgroup.com/en-au/products/wageeasy/)). | Reconcile pays in WageEasy; treat this tool as **time card transport + mapping**, not payroll calculation. |

**Automated checks in this repo:** `pytest` and `npm run test:web` cover parsing, mapping failures, overnight shifts, break handling, `employee_name` mismatch (one error line per affected row), and golden XML for the sample pay week ([`tests/fixtures/pay_week_sample.csv`](tests/fixtures/pay_week_sample.csv)). They do **not** certify WageEasy’s internal rules or Connecteam export quirks for every customer.

**Recommended acceptance process:** (1) run conversion on a real export in a test WageEasy company, (2) confirm import success and spot-check hours, (3) document any export-specific column quirks for your org.

### Python CLI vs browser regression parity

Use this table when arguing “consistency” across surfaces. **Golden XML** means the output must match [`tests/fixtures/expected_pay_week.xml`](tests/fixtures/expected_pay_week.xml) byte-for-byte for the same inputs.

| Scenario | Python CLI (`connecteam-to-wageeasy`) | Browser (`web/`) |
|----------|----------------------------------------|------------------|
| Connecteam **CSV** → WTC XML | Yes | Yes (same rules; Vitest golden match) |
| Connecteam **XLSX** (first sheet, preamble row) | No (export CSV or use browser) | Yes ([`web/src/lib/convert.test.ts`](web/src/lib/convert.test.ts)) |
| Unmapped employee / department aggregation | Yes | Yes |
| `employee_name` in `employees.csv` must match export | Yes (errors collected into one `ConversionError`) | Yes (same) |
| `--max-bytes-per-file` / `--max-data-rows` | Yes | Optional in API; UI may not expose all limits |
| WTC / XML → CSV (inverse) | No | Best-effort only ([`web/src/lib/wtcXmlToCsv.ts`](web/src/lib/wtcXmlToCsv.ts)); separate from payroll XML export |

**Known gap:** There is no automated check that a **live** `convertWorker` Web Worker run differs from `convertFromTexts`; the worker is a thin wrapper. Risk is considered low.

### WageEasy UAT checklist (time cards + payroll)

Use a **non-production** WageEasy company. Record: WageEasy build or version, import screen used, pay run id (if any), and the WageTeam commit or release tag.

1. **Import gate**  
   - Generate `.wtc` / `.xml` from a real Connecteam export for one pay window.  
   - Import into WageEasy; capture any warnings or rejected rows.  
   - Pass: file imports without structural errors; time cards appear for expected employees.

2. **Worked hours spot-check**  
   - Pick **N** employees (for example 10% of headcount or a minimum of 5), including at least one overnight shift and one row with unpaid break if your data has them.  
   - For each, compare total worked time for the window in Connecteam vs sum of imported segments / time card total in WageEasy.  
   - Pass: totals match within your agreed tolerance (remember break placement is a model, not clocked break times; see Behaviour).

3. **Payroll reconciliation (WageEasy is source of truth)**  
   - Run pay (or preview) in UAT for the same window.  
   - Reconcile gross, allowances, penalties, and costing **in WageEasy**; WageTeam does not compute awards, tax, super, or rounding.  
   - Pass: stakeholders sign off that differences (if any) are explained by payroll rules, not missing time segments.

4. **Export quirks log (org-specific)**  
   - Note any Connecteam column rename, locale date, extra title rows, or non-standard break columns.  
   - Update mappings or parser options if needed, and add a **private** regression file to your corpus process below (do not commit PII).

### Optional private regression corpus (“numeric coverage”)

If you need a **quantified** regression rate (for example “99% of rows match approved output”), maintain a **private** set of anonymized exports outside this repo:

1. **Corpus:** Redacted CSV and XLSX files representing each layout you care about (merged dates, 12h times, HR-style headers, etc.).  
2. **Approval:** For each file, store an approved golden `.wtc` / `.xml` (or a signed hash) produced once by a trusted run.  
3. **Automation:** A script in your internal tooling runs WageTeam (CLI and/or headless browser) over the corpus and diffs output; the metric is `(rows or files passing) / (total)`.  
4. **Governance:** Rotate the corpus when Connecteam or WageEasy changes export or import behaviour.

### GitHub Pages

Workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) builds `web/` and deploys `dist/` via **GitHub Actions**. In the repository **Settings → Pages**, set **Source** to **GitHub Actions**.

The site is served under **`https://<user>.github.io/<repo>/`**. The Vite **`base`** path must match the repository name: the workflow sets `VITE_BASE=/<repo>/`. If you rename the repo, update that variable (or add a repository variable) so asset URLs resolve.

## Behaviour (summary)

- **Mappings:** [`mappings/departments.csv`](mappings/departments.csv) (`key` → `department_id`) and [`mappings/employees.csv`](mappings/employees.csv) (`connecteam_user_id` → `time_card_no`). Department lookup uses **Job first**, then **Location** (see [`mappings/README.md`](mappings/README.md)).
- **Overnight shifts:** If end clock time is not after start on the shift date, the end is moved to the next calendar day.
- **Breaks:** WageEasy has no break field; unpaid break minutes are represented as a gap between two `<ShiftHours>` segments. Connecteam usually does not export **when** the break was taken, so paid time is split into two segments using a configurable rule (see below). Totals are unchanged; only segment boundaries differ.
  - **`midpoint` (default):** first paid block uses `floor(paid_seconds / 2)`, the second gets the remainder (gap in the middle).
  - **`late_first`:** first block uses `ceil(paid_seconds / 2)` (longer first paid block, unpaid gap starts later when paid seconds are odd).  
  **CLI:** `--break-paid-split midpoint|late_first`. **Browser:** Advanced → “Break placement”. Connecteam does not supply break start/end in the standard columns; if you need exact segment times, adjust times in WageEasy after import or extend the export pipeline later.
- **Preamble and merged dates:** Rows with **empty date and empty start and end** are skipped (even if User ID or name cells contain text), so subtitle lines under the header do not trigger `empty date` errors. When the **date cell is blank** but **start and end times are both present**, the shift date is **forward-filled** from the previous kept row (common Excel / Connecteam merged-date layout). The **first** data row must still have an explicit date; otherwise the run fails with an inherit error instead of guessing.
- **Same calendar date:** Multiple CSV rows for one employee on the same date are merged into **one** `<Shift>` with chronologically ordered `<ShiftHours>`.
- **Totals:** `<TotalHours>` is the sum of all segment lengths for that employee (decimal hours, trailing zeros stripped).
- **Errors:** Unmapped user IDs or department keys produce a failed run (no silent defaults). Repeated unmapped **employee** or **department** keys are reported **once per key** with a row count and the first affected row number; other row errors (for example parse or name mismatch) are still listed per row.
- **Privacy:** Error messages are printed to **stderr** and can include row numbers plus values from the CSV or mappings (for example user id, job, location, or name mismatch). Avoid redirecting stderr to shared or public logs if that would violate your handling rules for employee-related data.
- **Limits (optional):** `--max-bytes-per-file` rejects the Connecteam CSV or either mapping file if its size exceeds the limit. `--max-data-rows` rejects the timesheet CSV if it contains more than that many data rows (excluding the header). Both are off by default.
- **XML / CSV hygiene:** NUL (U+0000) bytes are removed from CSV text before parsing (the stdlib CSV reader cannot read them). Other characters illegal in XML 1.0 are stripped from values written into the WTC XML (`TimeCardNo`, `EmployeeName`, `Department`).

## Tests

```bash
PYTHONPATH=src python -m pytest tests/ -v
```

Fixtures cover the 2026-03-16–22-style pay week: overnight shift + break split, same-day double segment, and unmapped department failure. Golden XML: [`tests/fixtures/expected_pay_week.xml`](tests/fixtures/expected_pay_week.xml). A minimal Connecteam-style **XLSX** with a title row above headers lives at [`tests/fixtures/connecteam_style_timesheet.xlsx`](tests/fixtures/connecteam_style_timesheet.xlsx); regenerate it with `npm run generate:fixture-xlsx` from the repo root (requires `web` dependencies installed).

## Assumptions

- Connecteam **date and times are venue-local**; exported XML uses local ISO 8601 **without** a timezone suffix, as in your WageEasy audit.
