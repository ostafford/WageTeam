export class ConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversionError";
  }
}

export class UnmappedEmployeeError extends ConversionError {
  readonly rowNumber: number;
  readonly connecteamUserId: string;

  constructor(rowNumber: number, connecteamUserId: string) {
    super(
      `Row ${rowNumber}: unmapped Connecteam user id ${JSON.stringify(connecteamUserId)} ` +
        "(add to mappings/employees.csv)",
    );
    this.name = "UnmappedEmployeeError";
    this.rowNumber = rowNumber;
    this.connecteamUserId = connecteamUserId;
  }
}

export class UnmappedDepartmentError extends ConversionError {
  readonly rowNumber: number;
  readonly job: string;
  readonly location: string;

  constructor(rowNumber: number, job: string, location: string) {
    super(
      `Row ${rowNumber}: unmapped department for job=${JSON.stringify(job)} location=${JSON.stringify(location)} ` +
        "(add key to mappings/departments.csv)",
    );
    this.name = "UnmappedDepartmentError";
    this.rowNumber = rowNumber;
    this.job = job;
    this.location = location;
  }
}

export class EmployeeNameMismatchError extends ConversionError {
  constructor(rowNumber: number, expected: string, actual: string) {
    super(
      `Row ${rowNumber}: employee_name mismatch in mappings ` +
        `(expected ${JSON.stringify(expected)}, export has ${JSON.stringify(actual)})`,
    );
    this.name = "EmployeeNameMismatchError";
  }
}

export class RowParseError extends ConversionError {
  constructor(rowNumber: number, message: string) {
    super(`Row ${rowNumber}: ${message}`);
    this.name = "RowParseError";
  }
}
