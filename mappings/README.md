# Mapping CSV files

These files drive department and employee IDs. **Do not hardcode IDs in the converter**; update these CSVs when roster or cost-centre mappings change.

## `departments.csv`

Maps Connecteam **Job** or **Location** text to WageEasy **Department** (numeric string).

| Column | Required | Description |
|--------|----------|-------------|
| `key` | Yes | Exact string to match after trimming whitespace (case-sensitive unless you normalize exports). |
| `department_id` | Yes | Value written to `<Department>` in the XML. |

**Lookup precedence (Connecteam row → department):**

1. If the row’s **Job** field (after strip) is non-empty, look up `key == Job`.
2. Else if **Location** is non-empty, look up `key == Location`.
3. If both are empty or no row matches, the converter **fails** with the source row number.

Duplicate `key` values: the first row wins when loading (avoid duplicates).

## `employees.csv`

Maps Connecteam user identity to WageEasy **TimeCardNo**.

| Column | Required | Description |
|--------|----------|-------------|
| `connecteam_user_id` | Yes | Connecteam User ID / employee number from the export (string; leading zeros preserved if quoted in CSV). If the timesheet has **no User ID column**, use the same **surrogate key** as the tool (trimmed full name from `Employee Name` or `First name` + `Last name`) so each row in `employees.csv` matches the export. |
| `time_card_no` | Yes | Value written to `<TimeCardNo>`. |
| `employee_name` | No | If present and non-empty, must equal the export’s employee name (after strip); mismatch **fails** the run. |

Duplicate `connecteam_user_id`: first row wins.

**Surrogate keys:** When the export has no User ID column, the converter uses the resolved employee display name as the timesheet key. Two different people with the **identical** first and last name cannot be told apart without a unique id column in the file.

## Connecteam export columns (input)

The converter accepts common header variants (see `COLUMN_ALIASES` in `src/wage_team/csv_parse.py`). Expected logical fields:

| Field | Aliases (examples) |
|-------|---------------------|
| User ID | `User ID`, `UserID`, `Employee Number`, `Employee ID` (optional if name columns below are present; see surrogate keys above) |
| Employee Name | `Employee Name`, `Employee`, `Name` — or use **`First name`** + **`Last name`** together instead |
| Date | **`Start Date`**, `Date`, `Shift Date`, `Work Date` (`Start Date` is preferred when both `Start Date` and `Date` exist) |
| Start Time | `Start Time`, `Start`, `Clock In`, **`In`** |
| End Time | `End Time`, `End`, `Finish`, `Clock Out`, **`Out`** |
| Break (minutes) | `Total Break Time`, `Break`, `Break (minutes)` |
| Job | **`Title`**, `Job`, `Job Name`, `Role` |
| Location | `Location`, `Site`, **`Start - location`** |

**Assumption:** Date and times are **venue-local**; no timezone in the XML (ISO 8601 without offset), matching WageEasy expectations in your audit.

Date formats: `YYYY-MM-DD`, `DD/MM/YYYY`, `MM/DD/YYYY`. For slash-separated dates, `DD/MM/YYYY` is parsed before `MM/DD/YYYY` (see `parse_date` in `csv_parse.py`).
