import subprocess
import sys
from pathlib import Path

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def test_cli_writes_output(tmp_path: Path) -> None:
    out = tmp_path / "out.xml"
    r = subprocess.run(
        [
            sys.executable,
            "-m",
            "wage_team.cli",
            "--input",
            str(FIXTURES / "pay_week_sample.csv"),
            "--mappings",
            str(FIXTURES / "mappings"),
            "--output",
            str(out),
        ],
        cwd=str(FIXTURES.parent.parent),
        capture_output=True,
        text=True,
        env={**__import__("os").environ, "PYTHONPATH": "src"},
    )
    assert r.returncode == 0, r.stderr
    assert out.is_file()
    data = out.read_text(encoding="utf-8")
    assert "TimeCards" in data
    assert 'Version="2.3"' in data
