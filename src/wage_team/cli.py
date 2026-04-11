from __future__ import annotations

import argparse
import sys
from pathlib import Path

from wage_team.convert import convert_file
from wage_team.errors import ConversionError


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description="Convert Connecteam timesheet CSV to WageEasy WTC XML (TimeCards v2.3).",
    )
    p.add_argument(
        "--input",
        "-i",
        type=Path,
        required=True,
        help="Path to Connecteam CSV export",
    )
    p.add_argument(
        "--mappings",
        "-m",
        type=Path,
        required=True,
        help="Directory containing departments.csv and employees.csv",
    )
    p.add_argument(
        "--output",
        "-o",
        type=Path,
        required=True,
        help="Path to write WTC XML",
    )
    p.add_argument(
        "--max-bytes-per-file",
        type=int,
        default=None,
        metavar="N",
        help="Reject Connecteam CSV or a mapping file if larger than N bytes (default: no limit)",
    )
    p.add_argument(
        "--max-data-rows",
        type=int,
        default=None,
        metavar="N",
        help="Reject timesheet CSV if it has more than N data rows, excluding header (default: no limit)",
    )
    p.add_argument(
        "--break-paid-split",
        choices=("midpoint", "late_first"),
        default="midpoint",
        help="How to split paid time around unpaid break minutes (default: midpoint)",
    )
    args = p.parse_args(argv)

    if args.max_bytes_per_file is not None and args.max_bytes_per_file < 0:
        p.error("--max-bytes-per-file must be >= 0")
    if args.max_data_rows is not None and args.max_data_rows < 0:
        p.error("--max-data-rows must be >= 0")

    try:
        xml = convert_file(
            args.input,
            args.mappings,
            max_bytes_per_file=args.max_bytes_per_file,
            max_data_rows=args.max_data_rows,
            break_paid_split=args.break_paid_split,
        )
    except ConversionError as e:
        print(e, file=sys.stderr)
        return 1
    except OSError as e:
        print(f"IO error: {e}", file=sys.stderr)
        return 1

    try:
        args.output.write_text(xml, encoding="utf-8")
    except OSError as e:
        print(f"Could not write output: {e}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
