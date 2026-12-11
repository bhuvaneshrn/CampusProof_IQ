"""Per-company skill gaps for a student's target companies (ED-05).

Two inputs, each from a named source, and nothing else:
  * the student's OWN skills (this student's rows only; never a college or company average), counted as proven only while Verified
    and not past their expiry date;
  * the company's CURRENT requirements: the college's newest approved, not-yet-held drive for that company, with its JD version and
    eligibility policy version. If there is no current drive the gap is not computed and the page says so; nothing is assumed.
The output names the profile snapshot and the requirement version it used, so two views of the same company can be compared.
"""
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

from ..db import query_all, query_one, safe_json_parse

MAX_TARGETS = 10


def _live_verified(sk: Dict[str, Any], today: str) -> bool:
    return sk.get("state") == "Verified" and (not sk.get("expires_at") or str(sk["expires_at"])[:10] >= today)


def current_drive(college_id: int, company: str, today: Optional[str] = None) -> Optional[Dict[str, Any]]:
    today = today or date.today().isoformat()
    rows = query_all("SELECT * FROM drives WHERE college_id = $1 AND LOWER(company_name) = LOWER($2) AND status = 'approved' ORDER BY drive_date DESC, id DESC", [college_id, company])
    upcoming = [d for d in rows if str(d.get("drive_date") or "")[:10] >= today]
    return (sorted(upcoming, key=lambda d: str(d.get("drive_date")))[0] if upcoming else None)


def skill_status(name: str, skills: List[Dict[str, Any]], pending: set, today: str) -> Dict[str, Any]:
    mine = [s for s in skills if str(s.get("name") or "").lower() == name.lower()]
    if not mine:
        return {"skill": name, "status": "missing", "detail": "Not on your profile yet."}
    sk = max(mine, key=lambda s: int(s.get("confidence") or 0))
    if _live_verified(sk, today):
        return {"skill": name, "status": "met", "detail": f"Verified by {sk.get('verified_by') or 'a reviewer'}" + (f" until {str(sk['expires_at'])[:10]}" if sk.get("expires_at") else ""), "skillId": sk["id"]}
    if sk.get("state") == "Expired" or sk.get("state") == "Verified":
        return {"skill": name, "status": "expired", "detail": "Your verification has lapsed. Request re-verification.", "skillId": sk["id"]}
    if sk.get("state") in ("Evidence-linked", "Observed") or name.lower() in pending:
        return {"skill": name, "status": "awaiting_verification", "detail": "Evidence is attached but not verified yet.", "skillId": sk["id"]}
    return {"skill": name, "status": "claimed_only", "detail": "Only declared by you. Attach proof to get it verified.", "skillId": sk["id"]}


def company_gap(student: Dict[str, Any], company: str, skills: List[Dict[str, Any]], pending: set, today: Optional[str] = None) -> Dict[str, Any]:
    today = today or date.today().isoformat()
    drive = current_drive(student["college_id"], company, today)
    base = {"company": company, "computedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat()}
    if not drive:
        return {**base, "hasRequirements": False, "reason": "No current requirements are published for this company yet, so no gap can be calculated. You will see it here once your placement cell publishes a drive.", "mustHave": [], "preferred": []}
    must = [skill_status(n, skills, pending, today) for n in (safe_json_parse(drive.get("must_have_skills_json"), []) or [])]
    pref = [skill_status(n, skills, pending, today) for n in (safe_json_parse(drive.get("preferred_skills_json"), []) or [])]
    policy = query_one("SELECT name, version FROM eligibility_policies WHERE id = $1", [drive.get("eligibility_policy_id")]) if drive.get("eligibility_policy_id") else None
    met = sum(1 for m in must if m["status"] == "met")
    return {**base, "hasRequirements": True, "driveId": drive["id"], "role": drive.get("role_title"), "driveDate": drive.get("drive_date"),
            "requirementVersion": {"jdVersion": drive.get("jd_version"), "policy": (policy or {}).get("name"), "policyVersion": (policy or {}).get("version")},
            "mustHave": must, "preferred": pref, "mustHaveMet": met, "mustHaveTotal": len(must),
            "readyPct": round(met * 100 / len(must)) if must else None,
            "gaps": [m["skill"] for m in must if m["status"] != "met"],
            "basis": {"studentId": student["id"], "profileSkillsConsidered": len(skills), "verifiedSkillsLive": sum(1 for s in skills if _live_verified(s, today)),
                      "source": "your own skills and the company's current published drive"}}


def for_student(student: Dict[str, Any]) -> Dict[str, Any]:
    today = date.today().isoformat()
    targets = query_all("SELECT id, company_name, created_at FROM student_target_companies WHERE student_id = $1 ORDER BY id", [student["id"]])
    skills = query_all("SELECT * FROM skills WHERE student_id = $1", [student["id"]])
    pending = {str(r.get("skill_name") or "").lower() for r in query_all(
        "SELECT skill_name FROM mentor_requests WHERE student_id = $1 AND request_type = 'attestation' AND status IN ('pending','scheduled','resubmission_requested')", [student["id"]])}
    items = [{"id": t["id"], **company_gap(student, t["company_name"], skills, pending, today)} for t in targets]
    names = {t["company_name"].lower() for t in targets}
    offered = sorted({d["company_name"] for d in query_all("SELECT company_name FROM drives WHERE college_id = $1 AND status = 'approved'", [student["college_id"]])})
    return {"items": items, "suggestions": [c for c in offered if c.lower() not in names], "max": MAX_TARGETS}
