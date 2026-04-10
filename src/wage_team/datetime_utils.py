from __future__ import annotations

from datetime import date, datetime, time, timedelta


def shift_start_end(
    shift_date: date,
    start_time: time,
    end_time: time,
) -> tuple[datetime, datetime]:
    """
    Build naive start/end datetimes for one shift row.

    If end is not strictly after start on the same calendar day, end is taken as the
    next calendar day (overnight shift).
    """
    start_dt = datetime.combine(shift_date, start_time)
    end_dt = datetime.combine(shift_date, end_time)
    if end_dt <= start_dt:
        end_dt += timedelta(days=1)
    return start_dt, end_dt


def format_iso(dt: datetime) -> str:
    """WageEasy-style local ISO 8601 without timezone."""
    return dt.strftime("%Y-%m-%dT%H:%M:%S")
