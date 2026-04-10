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

Optional: `--max-bytes-per-file N` and `--max-data-rows N` (see Behaviour).

After install, the console entry point `connecteam-to-wageeasy` is available with the same flags.

The written file is UTF-8 XML (TimeCards v2.3); use a `.wtc` extension on `--output` if your payroll workflow expects that filename instead of `.xml`.

## Browser app (TypeScript, local-only)

The [`web/`](web/) package is a static **Vite** site: conversion runs **entirely in the user’s browser** (FileReader + the same rules as the Python tool). **No files are uploaded** to GitHub or any other server unless you add analytics or APIs yourself.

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

### GitHub Pages

Workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) builds `web/` and deploys `dist/` via **GitHub Actions**. In the repository **Settings → Pages**, set **Source** to **GitHub Actions**.

The site is served under **`https://<user>.github.io/<repo>/`**. The Vite **`base`** path must match the repository name: the workflow sets `VITE_BASE=/<repo>/`. If you rename the repo, update that variable (or add a repository variable) so asset URLs resolve.

## Behaviour (summary)

- **Mappings:** [`mappings/departments.csv`](mappings/departments.csv) (`key` → `department_id`) and [`mappings/employees.csv`](mappings/employees.csv) (`connecteam_user_id` → `time_card_no`). Department lookup uses **Job first**, then **Location** (see [`mappings/README.md`](mappings/README.md)).
- **Overnight shifts:** If end clock time is not after start on the shift date, the end is moved to the next calendar day.
- **Breaks:** WageEasy has no break field; unpaid break minutes are represented as a gap between two `<ShiftHours>` segments. Paid time is split **at the midpoint** of the shift (second-by-second; first half gets `floor(paid_seconds/2)`).
- **Same calendar date:** Multiple CSV rows for one employee on the same date are merged into **one** `<Shift>` with chronologically ordered `<ShiftHours>`.
- **Totals:** `<TotalHours>` is the sum of all segment lengths for that employee (decimal hours, trailing zeros stripped).
- **Errors:** Unmapped user IDs or department keys produce a failed run listing affected rows (no silent defaults).
- **Privacy:** Error messages are printed to **stderr** and can include row numbers plus values from the CSV or mappings (for example user id, job, location, or name mismatch). Avoid redirecting stderr to shared or public logs if that would violate your handling rules for employee-related data.
- **Limits (optional):** `--max-bytes-per-file` rejects the Connecteam CSV or either mapping file if its size exceeds the limit. `--max-data-rows` rejects the timesheet CSV if it contains more than that many data rows (excluding the header). Both are off by default.
- **XML / CSV hygiene:** NUL (U+0000) bytes are removed from CSV text before parsing (the stdlib CSV reader cannot read them). Other characters illegal in XML 1.0 are stripped from values written into the WTC XML (`TimeCardNo`, `EmployeeName`, `Department`).

## Tests

```bash
PYTHONPATH=src python -m pytest tests/ -v
```

Fixtures cover the 2026-03-16–22-style pay week: overnight shift + break split, same-day double segment, and unmapped department failure. Golden XML: [`tests/fixtures/expected_pay_week.xml`](tests/fixtures/expected_pay_week.xml).

## Assumptions

- Connecteam **date and times are venue-local**; exported XML uses local ISO 8601 **without** a timezone suffix, as in your WageEasy audit.
