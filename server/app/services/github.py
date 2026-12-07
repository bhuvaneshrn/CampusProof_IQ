"""GitHub analysis (drop-in replacement for server/app/services/github.py).

Fixes vs. previous version
  * NO fabricated fallback. Previously any API failure (rate limit, private repo, typo) returned invented stars,
    "Teammate A/B", 28 commits for the student and auto-mapped TypeScript/Python/SQL skills.
  * The submitting student is never defaulted to the repo owner, and is only credited with a contribution
    share if their declared username is actually in the contributor list.
  * Skills are only auto-mapped (`mappedSkills`) when contribution is verified; otherwise they are
    returned as `suggestedSkills` for a human to review.
  * Strict owner/repo validation (no query/path smuggling into the api.github.com URL).
  * `identityProof` is always "self-declared": a username string is NOT proof of account ownership.
    Real proof needs GitHub OAuth or a challenge (gist/file) - see PATCH_NOTES.
Return shape is unchanged; new keys: analysisFailed, contributionVerified, identityProof, suggestedSkills, unverifiedReason.
Callers MUST check `analysisFailed` / `contributionVerified` before creating evidence or skills.
"""
import asyncio
import os
import re
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote

import httpx

_OWNER = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})"
_REPO = r"[A-Za-z0-9._-]{1,100}"
_URL_RE = re.compile(rf"^https?://(?:www\.)?github\.com/({_OWNER})/({_REPO})(?:[/?#].*)?$", re.I)
_SHORT_RE = re.compile(rf"^({_OWNER})/({_REPO})$")


def parse_github_repo_url(raw: str) -> Optional[dict]:
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    cleaned = re.sub(r"\.git$", "", cleaned.rstrip("/"), flags=re.I)
    m = _URL_RE.match(cleaned) or _SHORT_RE.match(cleaned)
    if not m or m.group(2) in (".", ".."):
        return None
    return {"owner": m.group(1), "repo": re.sub(r"\.git$", "", m.group(2), flags=re.I)}


async def _gh_fetch(client: httpx.AsyncClient, url: str):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "CampusProof-IQ-Platform"}
    token = (os.getenv("GITHUB_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    resp = await client.get(url, headers=headers, timeout=12.0)
    if not resp.is_success:
        raise RuntimeError(f"GitHub API {resp.status_code}: {resp.text[:140]}")
    return resp.json()


def _failed(owner: str, repo: str, student: str, reason: str) -> dict:
    return {
        "live": False, "analysisFailed": True, "verified": False, "contributionVerified": False,
        "identityProof": "self-declared", "unverifiedReason": reason, "fallbackReason": reason,
        "repoUrl": f"https://github.com/{owner}/{repo}", "fullName": f"{owner}/{repo}", "ownerUsername": owner,
        "studentUsername": student, "defaultBranch": None,
        "description": "Repository could not be analysed. No evidence or skills were derived from it.",
        "stars": None, "forks": None, "openIssues": None, "totalMembers": None, "languages": [],
        "studentLanguagesUsed": [], "nameWiseCommits": [], "topMainBranchCommitter": None,
        "studentContributionPercent": None, "mappedSkills": [], "suggestedSkills": [], "complexityRating": None,
        "overview": f"Analysis unavailable ({reason}). Retry later or ask a mentor to attest this project manually.",
        "analyzedAt": datetime.now(timezone.utc).isoformat(),
    }


async def analyze_github_repository(repo_input: str, student_github_username: str = "") -> dict:
    parsed = parse_github_repo_url(repo_input)
    if not parsed:
        raise ValueError("Invalid GitHub repository link. Please provide https://github.com/owner/repo or owner/repo.")
    owner, repo = parsed["owner"], parsed["repo"]
    gh_user = (student_github_username or "").strip()

    try:
        async with httpx.AsyncClient() as client:
            base = f"https://api.github.com/repos/{quote(owner)}/{quote(repo)}"
            repo_data = await _gh_fetch(client, base)
            default_branch = repo_data.get("default_branch") or "main"

            async def safe_fetch(url: str, default):
                try:
                    return await _gh_fetch(client, url)
                except Exception:
                    return default

            contributors_raw, languages_raw, main_commits_raw = await asyncio.gather(
                safe_fetch(f"{base}/contributors?per_page=100", []),
                safe_fetch(f"{base}/languages", {}),
                safe_fetch(f"{base}/commits?sha={quote(default_branch)}&per_page=100", []),
            )
    except Exception as err:
        return _failed(owner, repo, gh_user, str(err))

    contributors = contributors_raw if isinstance(contributors_raw, list) else []
    total_members = len(contributors) or 1
    lang_entries = list((languages_raw or {}).items())
    total_bytes = sum(int(b or 0) for _, b in lang_entries) or 1
    languages = [{"name": n, "bytes": int(b), "percentage": round((int(b) / total_bytes) * 100, 1)} for n, b in lang_entries]

    main_commit_map = {}
    if isinstance(main_commits_raw, list):
        for c in main_commits_raw:
            author_obj = c.get("author") or {}
            commit_author = (c.get("commit") or {}).get("author") or {}
            login = author_obj.get("login") or commit_author.get("name") or owner
            key = login.lower()
            prev = main_commit_map.get(key) or {"name": commit_author.get("name") or login, "username": login,
                                                "avatarUrl": author_obj.get("avatar_url") or "", "mainBranchCommits": 0}
            prev["mainBranchCommits"] += 1
            main_commit_map[key] = prev

    rows = []
    for c in contributors:
        login = c.get("login") or ""
        info = main_commit_map.get(login.lower())
        rows.append({"name": (info or {}).get("name") or login, "username": login, "avatarUrl": c.get("avatar_url") or "",
                     "totalCommits": c.get("contributions") or 0,
                     "mainBranchCommits": info["mainBranchCommits"] if info else (c.get("contributions") or 0)})
    seen = {r["username"].lower() for r in rows}
    for key, info in main_commit_map.items():
        if key not in seen:
            rows.append({"name": info["name"], "username": info["username"], "avatarUrl": info["avatarUrl"],
                         "totalCommits": info["mainBranchCommits"], "mainBranchCommits": info["mainBranchCommits"]})
    rows.sort(key=lambda a: (a["mainBranchCommits"], a["totalCommits"]), reverse=True)
    top = rows[0] if rows else None

    total_sampled = sum(r["totalCommits"] for r in rows)
    student_entry = next((r for r in rows if gh_user and r["username"].lower() == gh_user.lower()), None)
    contribution_verified = student_entry is not None
    share = round(student_entry["totalCommits"] / total_sampled * 100) if (student_entry and total_sampled) else None

    skills = [l["name"] for l in languages[:6]]
    for t in (repo_data.get("topics") or [])[:4]:
        if t not in skills:
            skills.append(t)

    desc = repo_data.get("description") or ""
    stack = ", ".join(f"{l['name']} ({l['percentage']}%)" for l in languages) or "General Code"
    overview = (f"{repo_data.get('full_name')} has {total_members} contributor(s) and {total_sampled} recorded commits on "
                f"'{default_branch}'. " + (f"Top committer: {top['name']} (@{top['username']}). " if top else "")
                + f"Stack: {stack}. "
                + (f"Declared GitHub user @{gh_user} IS a listed contributor ({share}% of commits)." if contribution_verified
                   else "The submitting student is NOT verified as a contributor to this repository; no skills were auto-linked."))
    return {
        "live": True, "analysisFailed": False, "verified": False, "contributionVerified": contribution_verified,
        "identityProof": "self-declared", "unverifiedReason": None if contribution_verified else "declared GitHub username not found among contributors",
        "repoUrl": repo_data.get("html_url"), "fullName": repo_data.get("full_name"),
        "ownerUsername": (repo_data.get("owner") or {}).get("login") or owner, "studentUsername": gh_user,
        "defaultBranch": default_branch, "description": desc or "Technical project repository.",
        "stars": repo_data.get("stargazers_count") or 0, "forks": repo_data.get("forks_count") or 0,
        "openIssues": repo_data.get("open_issues_count") or 0, "totalMembers": total_members, "languages": languages,
        "studentLanguagesUsed": [l["name"] for l in languages] if contribution_verified else [],
        "nameWiseCommits": rows, "topMainBranchCommitter": top, "studentContributionPercent": share,
        "mappedSkills": skills if contribution_verified else [], "suggestedSkills": skills,
        "complexityRating": "High" if total_sampled > 40 else ("Moderate-High" if total_sampled > 12 else "Standard"),
        "overview": overview, "analyzedAt": datetime.now(timezone.utc).isoformat(),
    }


def record_github_verification(analysis, current_user):
    from .audit import log_audit

    log_audit(
        "GITHUB_REPO_VERIFIED",
        college_id=current_user.get("collegeId"),
        university_id=current_user.get("universityId"),
        actor_id=current_user["id"],
        actor_name=current_user["name"],
        actor_role=current_user["role"],
        target_type="github_repo",
        target_id=analysis["fullName"],
        details={
            "totalMembers": analysis["totalMembers"],
            "topMainCommitter": (analysis.get("topMainBranchCommitter") or {}).get("username"),
            "live": analysis["live"],
        },
    )
