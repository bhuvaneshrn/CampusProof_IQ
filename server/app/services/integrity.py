"""Repository-specific integrity support for mentor walkthroughs and attestations (ED-22).

Everything here is advisory and deterministic (no model, no scoring of the student):
- `coherence` compares a stored GitHub analysis with what the student claims and says plainly what it supports, what
  it does not and what it cannot tell. It never produces a verdict.
- `walkthrough_plan` turns the same analysis into questions about *this* repository and a small live-modification task
  for the mentor to set. The mentor edits both and records what actually happened.
- `check_basis` refuses an adverse decision whose stated basis is an automated or AI signal. Adverse outcomes
  (reject, not competent) must rest on the mentor's own review, a practical/walkthrough, or evidence the student
  could not account for.
"""
from typing import Any, Dict, List, Optional

HUMAN_BASES = {
    "mentor_review": "I reviewed the evidence and the work myself",
    "practical_or_walkthrough": "A practical assessment or walkthrough showed it",
    "student_could_not_explain": "The student could not explain or modify their own submission",
    "evidence_missing": "The evidence does not support the claim",
}
AUTOMATED_BASES = ("ai_signal", "ai_detection", "ai_generated", "automated_check", "plagiarism_score", "gptzero", "detector")
MODIFICATION_OUTCOMES = ("completed", "partial", "not_completed", "not_attempted")
COHERENCE_ASSESSMENTS = ("coherent", "partly_coherent", "incoherent", "not_assessed")

LANGUAGE_TASKS = {
    "python": ("add input validation to one function and a test that fails before the change", "Which function handles bad input, and what does it return?"),
    "javascript": ("add a guard for empty or invalid input in one handler and show it working", "Where is the request or event handled, and what happens on bad input?"),
    "typescript": ("tighten one type that is currently loose and fix what the compiler then reports", "Why did you type this value the way you did?"),
    "java": ("add a null/empty check to one service method and a unit test", "Which class owns this behaviour and why?"),
    "c++": ("fix or add one boundary check and explain the memory ownership of the object", "Who owns this object and when is it freed?"),
    "c": ("add one bounds check and explain the buffer's lifetime", "Who owns this buffer and how large can it be?"),
    "go": ("add one error check and propagate it with context", "How does an error travel from here to the caller?"),
    "sql": ("write one query that answers a new question from the existing tables, and say which index it uses", "Which index would this query use, and how would you check?"),
    "html": ("change one element's behaviour or layout and explain the cascade that applies", "Which rule wins for this element and why?"),
    "css": ("change one element's layout and explain the rule that wins", "Which rule wins for this element and why?"),
}


def _low(v: Any) -> str:
    return str(v or "").strip().lower()


def _languages(analysis: Dict[str, Any]) -> List[str]:
    out = []
    for l in analysis.get("languages") or []:
        n = l.get("name") if isinstance(l, dict) else l
        if n:
            out.append(str(n))
    return out


def coherence(analysis: Optional[Dict[str, Any]], student: Dict[str, Any], skill_name: Optional[str]) -> Dict[str, Any]:
    """What the stored repository analysis does and does not support. `status` is supports | concern | unknown."""
    checks: List[Dict[str, str]] = []

    def add(key: str, label: str, status: str, detail: str):
        checks.append({"key": key, "label": label, "status": status, "detail": detail})

    if not analysis or analysis.get("analysisFailed") or not analysis.get("live"):
        why = (analysis or {}).get("unverifiedReason") or "no live repository analysis is stored for this student"
        add("analysis", "Repository analysis", "unknown", f"Not available ({why}). Nothing below can be checked from data, so rely on the walkthrough.")
        return {"checks": checks, "advisoryOnly": True, "summary": {"supports": 0, "concern": 0, "unknown": 1}, "note": _NOTE}

    owner, declared = _low(analysis.get("ownerUsername")), _low(analysis.get("studentUsername") or student.get("github_username"))
    if analysis.get("contributionVerified"):
        add("contributor", "Student is a contributor", "supports", f"@{declared} appears among this repository's contributors.")
    else:
        add("contributor", "Student is a contributor", "concern", f"@{declared or 'the declared username'} was not found among the contributors. "
            "They may use another account; ask them to show the account and the commits.")
    members = analysis.get("totalMembers")
    share = analysis.get("studentContributionPercent")
    if share is None:
        add("share", "Share of commits", "unknown", "Commit share could not be computed.")
    elif members and members > 1 and share < 20:
        add("share", "Share of commits", "concern", f"{share}% of sampled commits in a {members}-person repository. Ask which parts they wrote.")
    else:
        add("share", "Share of commits", "supports", f"{share}% of sampled commits" + (f" in a {members}-person repository." if members else "."))
    if owner and declared:
        add("owner", "Repository owner", "supports" if owner == declared else "unknown",
            "The student owns the repository." if owner == declared else f"Owned by @{owner}, not by the student. Normal for team or fork work; ask how they came to work on it.")
    claimed = _low(skill_name)
    if claimed:
        langs = [_low(x) for x in _languages(analysis)] + [_low(x) for x in analysis.get("mappedSkills") or []]
        hit = any(claimed == x or claimed in x or x in claimed for x in langs if x)
        add("skill", f"Claimed skill: {skill_name}", "supports" if hit else "unknown",
            f"{skill_name} appears in the repository's languages or topics." if hit else
            f"{skill_name} does not appear in the repository's languages or topics. That is normal for skills that are not a language, so test it in the walkthrough.")
    add("history", "How the work was built", "unknown", "Commit timing and file contents are not examined. Ask the student to describe the order they built it in.")
    counts = {k: sum(1 for c in checks if c["status"] == k) for k in ("supports", "concern", "unknown")}
    return {"checks": checks, "advisoryOnly": True, "summary": counts, "note": _NOTE}


_NOTE = "Advisory only. These checks can prompt a question; they cannot reject a student or lower a skill. Only the mentor's own review can."


def walkthrough_plan(analysis: Optional[Dict[str, Any]], skill_name: Optional[str], repo_url: Optional[str]) -> Dict[str, Any]:
    langs = _languages(analysis or {})
    primary = langs[0] if langs else None
    name = (analysis or {}).get("fullName") or repo_url or "the submitted project"
    qs = [f"Walk me through {name}: what problem does it solve and how is it structured?",
          "Which part did you write yourself, and which parts came from a library, a template or a teammate?",
          "Show me the commit or file where you started. What did you build first, and what did you change your mind about?"]
    if (analysis or {}).get("totalMembers") and analysis["totalMembers"] > 1:
        qs.append(f"There are {analysis['totalMembers']} contributors. What was your part, and how did you agree on interfaces with the others?")
    if skill_name:
        qs.append(f"Where in this project did you use {skill_name}, and what would break if you removed it?")
    if primary:
        qs.append(f"The project is mostly {primary}. Pick one function and explain what happens line by line.")
    task, why = LANGUAGE_TASKS.get(_low(primary), ("make one small change to a file of the student's choosing and show it working", "What did you change and how do you know it works?"))
    qs.append(why)
    return {"repository": name, "primaryLanguage": primary, "questions": qs,
            "liveModification": {"task": f"In the student's own repository, live: {task}.", "timeBoxMinutes": 15,
                                 "guidance": "Ask them to share their screen and make the change themselves. Judge whether they navigate the code as its author would; "
                                             "do not judge typing speed. Edit the task to suit the code you can see."},
            "advisoryOnly": True,
            "note": "Prompts drafted from the repository's languages and contributors. Edit freely: the mentor decides what to ask."}


def check_basis(basis: Optional[str]) -> str:
    """Return a stored basis for an adverse decision, or raise ValueError with a message for the mentor."""
    b = _low(basis)
    if not b:
        return "mentor_review"       # the decision is by definition a mentor's; callers that want it stated pass `basis`
    if b in AUTOMATED_BASES or b not in HUMAN_BASES:
        raise ValueError("An adverse decision cannot rest on an AI or automated signal. Choose what you observed yourself: "
                         + "; ".join(HUMAN_BASES.values()) + ".")
    return b


def check_integrity_input(live: Any, coh: Any) -> Dict[str, Any]:
    """Validate the structured integrity record a mentor attaches to a walkthrough evaluation."""
    out: Dict[str, Any] = {}
    if live not in (None, {}):
        if not isinstance(live, dict) or live.get("outcome") not in MODIFICATION_OUTCOMES:
            raise ValueError(f"liveModification.outcome must be one of: {', '.join(MODIFICATION_OUTCOMES)}.")
        out["liveModification"] = {"task": str(live.get("task") or "")[:500], "outcome": live["outcome"], "notes": str(live.get("notes") or "")[:2000]}
    if coh not in (None, {}):
        if not isinstance(coh, dict) or coh.get("assessment") not in COHERENCE_ASSESSMENTS:
            raise ValueError(f"coherence.assessment must be one of: {', '.join(COHERENCE_ASSESSMENTS)}.")
        out["coherence"] = {"assessment": coh["assessment"], "notes": str(coh.get("notes") or "")[:2000]}
    return out
