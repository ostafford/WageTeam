from wage_team.mappings import resolve_department


def test_department_job_precedes_location() -> None:
    d = {"A": "1", "B": "2"}
    assert resolve_department("A", "B", d) == "1"


def test_department_falls_back_to_location() -> None:
    d = {"Site X": "9"}
    assert resolve_department("", "Site X", d) == "9"
    assert resolve_department("  ", "Site X", d) == "9"
