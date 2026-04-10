from __future__ import annotations

from datetime import datetime, timedelta

from wage_team.errors import RowParseError


def midpoint_break_segments(
    start_dt: datetime,
    end_dt: datetime,
    break_minutes: int,
    *,
    row_number: int,
) -> list[tuple[datetime, datetime]]:
    """
    Return one or two (start, finish) segments.

    If break_minutes == 0: single segment [start_dt, end_dt].

    If break_minutes > 0: two segments with equal paid duration (within one second);
    the second segment gets any remainder second. The gap between segments equals break_minutes.
    """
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
    # First segment gets floor(half), second gets remainder so paid_sec1 + paid_sec2 == paid_sec.
    paid_sec1 = paid_sec // 2
    paid_sec2 = paid_sec - paid_sec1

    finish1 = start_dt + timedelta(seconds=paid_sec1)
    start2 = finish1 + break_td
    finish2 = start2 + timedelta(seconds=paid_sec2)

    if finish2 != end_dt:
        # Should not happen if math is consistent; guard for floating issues.
        raise RowParseError(row_number, "internal error: segment reconstruction mismatch")

    return [(start_dt, finish1), (start2, finish2)]
