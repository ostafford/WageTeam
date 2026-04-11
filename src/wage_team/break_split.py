from __future__ import annotations

from datetime import datetime, timedelta

from wage_team.errors import RowParseError


def break_paid_segments(
    start_dt: datetime,
    end_dt: datetime,
    break_minutes: int,
    *,
    row_number: int,
    paid_split: str = "midpoint",
) -> list[tuple[datetime, datetime]]:
    """
    Return one or two (start, finish) paid segments with an unpaid gap of break_minutes between them.

    If break_minutes == 0: single segment [start_dt, end_dt].

    paid_split:
      midpoint — first segment gets floor(half of paid seconds); second gets remainder (default).
      late_first — first segment gets ceil(half of paid seconds); gap starts later when paid seconds are odd.
    """
    if paid_split not in ("midpoint", "late_first"):
        raise RowParseError(row_number, f"invalid break paid split: {paid_split!r}")
    if break_minutes < 0:
        raise RowParseError(row_number, "negative break minutes")
    if end_dt <= start_dt:
        raise RowParseError(row_number, "end must be after start")

    wall = end_dt - start_dt
    break_td = timedelta(minutes=break_minutes)

    if break_minutes == 0:
        return [(start_dt, end_dt)]

    paid = wall - break_td
    if paid.total_seconds() <= 0:
        raise RowParseError(
            row_number,
            f"break ({break_minutes} min) exceeds or equals shift length ({wall})",
        )

    paid_sec = int(paid.total_seconds())
    if paid_split == "late_first":
        paid_sec1 = (paid_sec + 1) // 2  # ceil(paid_sec / 2) for non-negative int
    else:
        paid_sec1 = paid_sec // 2
    paid_sec2 = paid_sec - paid_sec1

    finish1 = start_dt + timedelta(seconds=paid_sec1)
    start2 = finish1 + break_td
    finish2 = start2 + timedelta(seconds=paid_sec2)

    if finish2 != end_dt:
        raise RowParseError(row_number, "internal error: segment reconstruction mismatch")

    return [(start_dt, finish1), (start2, finish2)]


def midpoint_break_segments(
    start_dt: datetime,
    end_dt: datetime,
    break_minutes: int,
    *,
    row_number: int,
) -> list[tuple[datetime, datetime]]:
    """Same as break_paid_segments(..., paid_split=\"midpoint\")."""
    return break_paid_segments(
        start_dt,
        end_dt,
        break_minutes,
        row_number=row_number,
        paid_split="midpoint",
    )
