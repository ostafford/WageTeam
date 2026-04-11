from datetime import date, datetime, time, timedelta

import pytest

from wage_team.break_split import break_paid_segments, midpoint_break_segments
from wage_team.datetime_utils import shift_start_end
from wage_team.errors import RowParseError


def test_shift_start_end_same_day() -> None:
    d = date(2026, 3, 18)
    s, e = shift_start_end(d, time(9, 0), time(17, 0))
    assert s == datetime(2026, 3, 18, 9, 0, 0)
    assert e == datetime(2026, 3, 18, 17, 0, 0)


def test_shift_start_end_overnight() -> None:
    d = date(2026, 3, 19)
    s, e = shift_start_end(d, time(21, 0), time(1, 15))
    assert s == datetime(2026, 3, 19, 21, 0, 0)
    assert e == datetime(2026, 3, 20, 1, 15, 0)


def test_midpoint_break_gap_equals_break() -> None:
    start = datetime(2026, 3, 19, 21, 0, 0)
    end = datetime(2026, 3, 20, 1, 15, 0)
    segs = midpoint_break_segments(start, end, 30, row_number=2)
    assert len(segs) == 2
    (a0, a1), (b0, b1) = segs
    assert a0 == start
    assert b1 == end
    gap = b0 - a1
    assert gap == timedelta(minutes=30)
    paid = (a1 - a0) + (b1 - b0)
    assert paid == (end - start) - timedelta(minutes=30)


def test_midpoint_break_equal_paid_seconds() -> None:
    start = datetime(2026, 3, 19, 21, 0, 0)
    end = datetime(2026, 3, 20, 1, 15, 0)
    segs = midpoint_break_segments(start, end, 30, row_number=2)
    (a0, a1), (b0, b1) = segs
    d1 = int((a1 - a0).total_seconds())
    d2 = int((b1 - b0).total_seconds())
    assert abs(d1 - d2) <= 1


def test_no_break_single_segment() -> None:
    start = datetime(2026, 3, 20, 9, 0, 0)
    end = datetime(2026, 3, 20, 12, 0, 0)
    segs = midpoint_break_segments(start, end, 0, row_number=2)
    assert segs == [(start, end)]


def test_break_exceeds_shift_errors() -> None:
    start = datetime(2026, 3, 20, 9, 0, 0)
    end = datetime(2026, 3, 20, 10, 0, 0)
    with pytest.raises(RowParseError):
        midpoint_break_segments(start, end, 120, row_number=5)


def test_late_first_swaps_one_second_vs_midpoint_when_paid_seconds_odd() -> None:
    """When total paid seconds is odd, late_first assigns the extra second to the first block."""
    start = datetime(2026, 3, 20, 10, 0, 0)
    end = datetime(2026, 3, 20, 12, 0, 1)
    mid = break_paid_segments(start, end, 1, row_number=1, paid_split="midpoint")
    late = break_paid_segments(start, end, 1, row_number=1, paid_split="late_first")
    (m0, m1), (m2, m3) = mid
    (l0, l1), (l2, l3) = late
    assert m0 == l0 == start
    assert m3 == l3 == end
    assert m1 == datetime(2026, 3, 20, 10, 59, 30)
    assert l1 == datetime(2026, 3, 20, 10, 59, 31)
    assert int((m1 - m0).total_seconds()) + 1 == int((l1 - l0).total_seconds())
    assert m1 != l1


def test_invalid_paid_split_errors() -> None:
    start = datetime(2026, 3, 20, 9, 0, 0)
    end = datetime(2026, 3, 20, 12, 0, 0)
    with pytest.raises(RowParseError):
        break_paid_segments(start, end, 5, row_number=3, paid_split="nope")
