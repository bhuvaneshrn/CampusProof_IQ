"""Personal learning path from mock results, and proof that it worked (ED-07).

  mock attempt -> its weak topics -> one evidence-producing task per topic (open tasks are never duplicated)
  task done    -> a reviewer decides the evidence -> the skill becomes Verified (or does not)

`outcomes` keeps those two facts apart: a finished task is only activity. An improvement counts when the skill's recorded state moved
to a live Verified state after the task was created, and a later mock attempt is compared only when one exists.
"""
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from ..db import query, query_all, query_one, safe_json_parse

MAX_PER_ATTEMPT = 3
DUE_DAYS = 14
# the mock scorer's own topic labels, mapped to the skill a reviewer can verify; any other topic is used as its own skill label
TOPIC_SKILLS = {"Coding / SQL Optimization": "SQL", "Data Structures & Coding": "Data Structures"}
DONE = ("completed",)


def _now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _live_verified(sk: Optional[Dict[str, Any]]) -> bool:
    return bool(sk) and sk.get("state") == "Verified" and (not sk.get("expires_at") or str(sk["expires_at"])[:10] >= date.today().isoformat())


def _skill(student_id: int, name: str) -> Optional[Dict[str, Any]]:
    return query_one("SELECT * FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1", [student_id, name])


def create_task(student: Dict[str, Any], skill_name: str, title: str, description: str, origin_type: str, origin_id: Optional[int], topic: Optional[str]) -> Optional[Dict[str, Any]]:
    """One open task per skill. Returns None when the student already has one open for it."""
    if query_one("SELECT id FROM learning_tasks WHERE student_id = $1 AND LOWER(skill_name) = LOWER($2) AND status IN ('pending','in_progress','submitted','under_review','needs_revision')", [student["id"], skill_name]):
        return None
    sk = _skill(student["id"], skill_name)
    due = (date.today() + timedelta(days=DUE_DAYS)).isoformat()
    return query_one(
        """INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status, assigned_at, updated_at,
               origin_type, origin_id, origin_topic, skill_state_at_creation, skill_confidence_at_creation)
           VALUES ($1,$2,$3,$4,$5,'mini_project',$6,'pending',$7,$7,$8,$9,$10,$11,$12) RETURNING *""",
        [student["id"], student["college_id"], skill_name, title, description, due, _now(), origin_type, origin_id, topic,
         (sk or {}).get("state") or "None", int((sk or {}).get("confidence") or 0)])


def from_attempt(student: Dict[str, Any], attempt: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Builds the path for a finished mock attempt. Nothing weak, nothing created."""
    weak = [t for t in (safe_json_parse(attempt.get("weak_topics_json"), []) or []) if str(t).strip()]
    created = []
    for topic in weak[:MAX_PER_ATTEMPT]:
        skill = TOPIC_SKILLS.get(topic, str(topic))
        row = create_task(student, skill, f"Fix the gap from your mock drive: {topic}",
                          f"Your mock drive showed a weak area in {topic}. Build a small piece of work that shows {skill} and submit the link. "
                          "A reviewer decides whether it proves the skill; finishing the task alone does not verify it.",
                          "mock_attempt", attempt["id"], str(topic))
        if row:
            created.append(row)
    if created:
        query("INSERT INTO notifications (user_id, college_id, title, message, category) SELECT user_id, college_id, $1, $2, 'info' FROM student_profiles WHERE id = $3",
              [f"Your learning path has {len(created)} new task(s)", "Created from the weak areas in your latest mock drive: " + ", ".join(t["origin_topic"] for t in created), student["id"]])
    return created


def outcomes(student: Dict[str, Any]) -> Dict[str, Any]:
    tasks = query_all("SELECT * FROM learning_tasks WHERE student_id = $1 AND origin_type IS NOT NULL ORDER BY id", [student["id"]])
    attempts = query_all("SELECT id, created_at, aptitude_score, aptitude_total, machine_score, machine_total, coding_score, coding_total, interview_score, interview_total FROM mock_attempts WHERE student_id = $1 ORDER BY id", [student["id"]])

    def pct(a):
        tot = sum(int(a.get(k) or 0) for k in ("aptitude_total", "machine_total", "coding_total", "interview_total"))
        return round(sum(int(a.get(k) or 0) for k in ("aptitude_score", "machine_score", "coding_score", "interview_score")) * 100 / tot) if tot else None
    items, by_skill = [], {}
    for t in tasks:
        sk = _skill(student["id"], t["skill_name"])
        done = t.get("status") in DONE
        was = t.get("skill_state_at_creation") or "None"
        improved = _live_verified(sk) and was != "Verified"
        origin = next((a for a in attempts if a["id"] == t.get("origin_id")), None) if t.get("origin_type") == "mock_attempt" else None
        later = next((a for a in attempts if origin and a["id"] > origin["id"]), None)
        item = {"taskId": t["id"], "skill": t["skill_name"], "topic": t.get("origin_topic"), "origin": t.get("origin_type"), "originId": t.get("origin_id"),
                "taskStatus": t.get("status"), "taskDone": done, "skillBefore": was, "skillNow": (sk or {}).get("state") or "None",
                "confidenceBefore": t.get("skill_confidence_at_creation"), "confidenceNow": int((sk or {}).get("confidence") or 0) if sk else None,
                "verifiedImprovement": improved,
                "result": "verified_improvement" if improved else ("done_not_verified" if done else "in_progress"),
                "mockBefore": pct(origin) if origin else None, "mockAfter": pct(later) if later else None}
        item["mockChange"] = item["mockAfter"] - item["mockBefore"] if item["mockBefore"] is not None and item["mockAfter"] is not None else None
        items.append(item)
        by_skill[t["skill_name"].lower()] = item
    return {"items": items, "summary": {"tasks": len(items), "tasksDone": sum(1 for i in items if i["taskDone"]),
                                        "verifiedImprovements": sum(1 for i in items if i["verifiedImprovement"]),
                                        "doneButNotVerified": sum(1 for i in items if i["result"] == "done_not_verified")},
            "note": "A finished task is activity. A skill counts as improved only when a reviewer has verified it since the task was created."}
