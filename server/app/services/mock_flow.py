"""Timed, ordered flow of a college mock drive.

Register -> wait for the scheduled start -> Round 1 Aptitude (30 min, 30 questions, no camera)
-> Round 2 Machine tests (2 problems, 25 min each, own test cases) -> Round 3 AI interview (25 min, camera on).

Every round is timed on the server: the clock starts when the student opens the round, and a round that is not
finished by its limit counts as done. A round can only be opened after the previous one is done.
"""
import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from ..db import query, query_all, query_one, safe_json_parse

APTITUDE_SECONDS = 30 * 60
MACHINE_SECONDS = 25 * 60
INTERVIEW_SECONDS = 25 * 60
MAX_MACHINE_TESTS = 2

# Round -> whether the camera proctor runs. Aptitude is camera-free; the AI interview is camera-on.
CAMERA_ON = {"aptitude": False, "machine": False, "interview": True}


def gating_enabled() -> bool:
    """Scheduled start times are enforced only when MOCK_ENFORCE_START is switched on. It is off by default while the
    drive is being tested; the code path is complete, so turning it on locks every drive until its start."""
    return (os.getenv("MOCK_ENFORCE_START") or "false").strip().lower() in ("1", "true", "yes", "on")


def _tz() -> timezone:
    try:
        minutes = int(os.getenv("MOCK_TZ_OFFSET_MINUTES") or 330)   # India Standard Time unless configured
    except ValueError:
        minutes = 330
    return timezone(timedelta(minutes=minutes))


def _parse_time(text: Optional[str]) -> tuple[int, int]:
    raw = (text or "").strip().upper()
    for fmt in ("%I:%M %p", "%I:%M%p", "%I %p", "%H:%M", "%H:%M:%S"):
        try:
            t = datetime.strptime(raw, fmt)
            return t.hour, t.minute
        except ValueError:
            continue
    return 10, 0                                                    # drive default when the time is missing or free text


def starts_at(drive: Dict[str, Any]) -> Optional[datetime]:
    date_text = str(drive.get("scheduled_date") or "")[:10]
    try:
        day = datetime.strptime(date_text, "%Y-%m-%d")
    except ValueError:
        return None
    hour, minute = _parse_time(drive.get("scheduled_time"))
    return day.replace(hour=hour, minute=minute, tzinfo=_tz()).astimezone(timezone.utc)


def start_info(drive: Dict[str, Any], now: datetime) -> Dict[str, Any]:
    at = starts_at(drive)
    started = (not gating_enabled()) or at is None or now >= at
    return {
        "startsAt": at.isoformat() if at else None,
        "started": started,
        "secondsToStart": 0 if started or at is None else max(0, int((at - now).total_seconds())),
        "serverNow": now.isoformat(),
    }


def require_started(drive: Dict[str, Any], now: datetime) -> None:
    info = start_info(drive, now)
    if not info["started"]:
        raise HTTPException(status_code=409, detail="This mock drive has not started yet. You can attend once the scheduled time is reached.")


def round_plan(coding_count: int) -> List[Dict[str, Any]]:
    """The ordered rounds of one drive: aptitude, one machine test per coding problem (at most two), interview."""
    machine = max(1, min(MAX_MACHINE_TESTS, coding_count))
    plan = [{"key": "aptitude", "label": "Aptitude", "group": "aptitude", "limitSeconds": APTITUDE_SECONDS, "camera": CAMERA_ON["aptitude"]}]
    for i in range(machine):
        plan.append({"key": f"machine_{i + 1}", "label": f"Machine test {i + 1}", "group": "machine", "problemIndex": i,
                     "limitSeconds": MACHINE_SECONDS, "camera": CAMERA_ON["machine"]})
    plan.append({"key": "interview", "label": "AI interview", "group": "interview", "limitSeconds": INTERVIEW_SECONDS, "camera": CAMERA_ON["interview"]})
    return plan


def attempt_number(drive_id: int, student_id: int) -> int:
    return int((query_one("SELECT COUNT(*) AS n FROM mock_attempts WHERE mock_drive_id = $1 AND student_id = $2", [drive_id, student_id]) or {}).get("n") or 0)


def _ts(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def flow_state(drive: Dict[str, Any], student_id: int, coding_count: int, now: datetime) -> Dict[str, Any]:
    attempt = attempt_number(drive["id"], student_id)
    sessions = {r["round_key"]: r for r in query_all(
        "SELECT * FROM mock_round_sessions WHERE mock_drive_id = $1 AND student_id = $2 AND attempt_no = $3", [drive["id"], student_id, attempt])}
    rounds, previous_done = [], True
    for spec in round_plan(coding_count):
        s = sessions.get(spec["key"])
        started_at, finished_at = _ts(s and s.get("started_at")), _ts(s and s.get("finished_at"))
        remaining = None
        if not started_at:
            status = "available" if previous_done else "locked"
        elif finished_at:
            status = "done"
        else:
            remaining = int(spec["limitSeconds"] - (now - started_at).total_seconds())
            status = "running" if remaining > 0 else "done"
            remaining = max(0, remaining)
        rounds.append({**spec, "status": status, "remainingSeconds": remaining, "startedAt": started_at.isoformat() if started_at else None})
        previous_done = status == "done"
    saved = {r["key"]: safe_json_parse(sessions[r["key"]].get("answers_json"), None) for r in rounds if r["status"] == "done" and r["key"] in sessions}
    return {"attemptNo": attempt, "rounds": rounds, "saved": {k: v for k, v in saved.items() if v},
            "complete": all(r["status"] == "done" for r in rounds), **start_info(drive, now)}


def start_round(drive: Dict[str, Any], student_id: int, coding_count: int, key: str, now: datetime) -> Dict[str, Any]:
    require_started(drive, now)
    state = flow_state(drive, student_id, coding_count, now)
    current = next((r for r in state["rounds"] if r["key"] == key), None)
    if not current:
        raise HTTPException(status_code=404, detail="Unknown round for this drive.")
    if current["status"] == "locked":
        raise HTTPException(status_code=409, detail="Finish the previous round first. Rounds run in order.")
    if current["status"] == "done":
        raise HTTPException(status_code=409, detail=f"{current['label']} is already finished and cannot be reopened.")
    if current["status"] == "available":
        query("""INSERT INTO mock_round_sessions (mock_drive_id, student_id, attempt_no, round_key, started_at)
                 VALUES ($1,$2,$3,$4,$5) ON CONFLICT (mock_drive_id, student_id, attempt_no, round_key) DO NOTHING""",
              [drive["id"], student_id, state["attemptNo"], key, now.isoformat()])
    return flow_state(drive, student_id, coding_count, now)


def finish_round(drive: Dict[str, Any], student_id: int, coding_count: int, key: str, now: datetime, answers: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    state = flow_state(drive, student_id, coding_count, now)
    current = next((r for r in state["rounds"] if r["key"] == key), None)
    if not current:
        raise HTTPException(status_code=404, detail="Unknown round for this drive.")
    if current["status"] == "running":
        blob = json.dumps(answers)[:200000] if isinstance(answers, dict) and answers else None
        query("""UPDATE mock_round_sessions SET finished_at = $1, answers_json = $2
                 WHERE mock_drive_id = $3 AND student_id = $4 AND attempt_no = $5 AND round_key = $6 AND finished_at IS NULL""",
              [now.isoformat(), blob, drive["id"], student_id, state["attemptNo"], key])
    return flow_state(drive, student_id, coding_count, now)


def require_running(drive: Dict[str, Any], student_id: int, coding_count: int, key: str, now: datetime) -> None:
    if not gating_enabled():
        return
    state = flow_state(drive, student_id, coding_count, now)
    current = next((r for r in state["rounds"] if r["key"] == key), None)
    if not current or current["status"] != "running":
        raise HTTPException(status_code=409, detail="This round is not open. Start it from the drive page and finish it within its time limit.")


def interrupted_round(drive_id: int, student_id: int, attempt_no: int, coding_count: int) -> Optional[Dict[str, Any]]:
    """The round a student was in when an attempt ended: the last round that has a clock, in plan order."""
    sessions = {r["round_key"]: r for r in query_all(
        "SELECT * FROM mock_round_sessions WHERE mock_drive_id = $1 AND student_id = $2 AND attempt_no = $3", [drive_id, student_id, attempt_no])}
    plan = round_plan(coding_count)
    reached = [spec for spec in plan if spec["key"] in sessions]
    if not reached:
        return {"key": plan[0]["key"], "label": plan[0]["label"], "finished": [], "reached": False}
    last = reached[-1]
    return {"key": last["key"], "label": last["label"], "finished": [s["key"] for s in reached[:-1]], "reached": True}


def carry_over(drive_id: int, student_id: int, from_attempt: int, to_attempt: int, restart_key: str, coding_count: int) -> List[str]:
    """Start the next run where the interrupted one stopped: every round before `restart_key` keeps its finished clock and its
    saved answers; `restart_key` and anything after it start fresh. Returns the kept round keys."""
    kept = []
    for spec in round_plan(coding_count):
        if spec["key"] == restart_key:
            break
        row = query_one("SELECT * FROM mock_round_sessions WHERE mock_drive_id = $1 AND student_id = $2 AND attempt_no = $3 AND round_key = $4",
                        [drive_id, student_id, from_attempt, spec["key"]])
        if not row:
            break
        started = _ts(row.get("started_at"))
        finished = row.get("finished_at") or (started + timedelta(seconds=spec["limitSeconds"])).isoformat()
        query("""INSERT INTO mock_round_sessions (mock_drive_id, student_id, attempt_no, round_key, started_at, finished_at, answers_json)
                 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (mock_drive_id, student_id, attempt_no, round_key) DO NOTHING""",
              [drive_id, student_id, to_attempt, spec["key"], row["started_at"], finished, row.get("answers_json")])
        kept.append(spec["key"])
    return kept
