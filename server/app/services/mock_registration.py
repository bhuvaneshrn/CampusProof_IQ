from datetime import datetime, timezone

from fastapi import HTTPException


def parse_window(start: str | None, end: str | None) -> tuple[str | None, str | None]:
    if start is None and end is None:
        return None, None
    try:
        starts_at = datetime.fromisoformat(start)
        ends_at = datetime.fromisoformat(end)
        if starts_at.utcoffset() is None or ends_at.utcoffset() is None:
            raise ValueError
    except (ValueError, TypeError, OverflowError):
        raise HTTPException(status_code=400, detail="Enter a registration start and end with dates, times, and a time zone.")
    if starts_at >= ends_at:
        raise HTTPException(status_code=400, detail="Registration must end after it opens.")
    return starts_at.astimezone(timezone.utc).isoformat(), ends_at.astimezone(timezone.utc).isoformat()


def registration_status(event: dict, now: datetime) -> str:
    if event.get("status") in ("completed", "ended", "rejected", "pending_tnp"):
        return "closed"
    start = event.get("registration_starts_at")
    end = event.get("registration_ends_at")
    scheduled_date = event.get("scheduled_date")
    if scheduled_date and event.get("status") not in ("ongoing", "upcoming") and str(scheduled_date)[:10] < now.date().isoformat():
        return "closed"
    if end and now >= datetime.fromisoformat(end):
        return "closed"
    if start and now < datetime.fromisoformat(start):
        return "upcoming"
    legacy_deadline = event.get("registration_deadline") or event.get("scheduled_date")
    if not end and legacy_deadline and str(legacy_deadline)[:10] < now.date().isoformat():
        return "closed"
    return "open"


def require_open(event: dict, now: datetime) -> None:
    status = registration_status(event, now)
    if status == "upcoming":
        raise HTTPException(status_code=409, detail="Registration has not opened yet.")
    if status == "closed":
        raise HTTPException(status_code=409, detail="Registration is closed.")
