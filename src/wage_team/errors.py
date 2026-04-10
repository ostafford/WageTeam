from __future__ import annotations


class ConversionError(Exception):
    """Base class for conversion failures."""

    pass


class UnmappedEmployeeError(ConversionError):
    def __init__(self, row_number: int, connecteam_user_id: str) -> None:
        self.row_number = row_number
        self.connecteam_user_id = connecteam_user_id
        super().__init__(
            f"Row {row_number}: unmapped Connecteam user id {connecteam_user_id!r} "
            "(add to mappings/employees.csv)"
        )


class UnmappedDepartmentError(ConversionError):
    def __init__(self, row_number: int, job: str, location: str) -> None:
        self.row_number = row_number
        self.job = job
        self.location = location
        super().__init__(
            f"Row {row_number}: unmapped department for job={job!r} location={location!r} "
            "(add key to mappings/departments.csv)"
        )


class EmployeeNameMismatchError(ConversionError):
    def __init__(self, row_number: int, expected: str, actual: str) -> None:
        super().__init__(
            f"Row {row_number}: employee_name mismatch in mappings "
            f"(expected {expected!r}, export has {actual!r})"
        )


class RowParseError(ConversionError):
    def __init__(self, row_number: int, message: str) -> None:
        super().__init__(f"Row {row_number}: {message}")
