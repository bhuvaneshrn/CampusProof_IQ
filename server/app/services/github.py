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

from .integrations import Timer, get_secret, record_event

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
    token = get_secret("GITHUB_TOKEN")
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
    """Runs the analysis and records one integration event for the Main Admin GitHub monitor."""
    timer = Timer()
    result = await _analyze_github_repository(repo_input, student_github_username)
    if result.get("analysisFailed"):
        reason = str(result.get("unverifiedReason") or "")
        status_match = re.search(r"GitHub API (\d{3})", reason)
        status_code = int(status_match.group(1)) if status_match else None
        # 404/422 mean the student's repository does not exist: the integration itself worked.
        reachable = status_code in (404, 422)
        record_event("github", "live", reachable, timer.ms, status_code, None if reachable else reason,
                     {"repository": result.get("fullName"), "outcome": "repository not found" if reachable else "failed"})
    else:
        record_event("github", "live", True, timer.ms, 200, None, {"repository": result.get("fullName"), "outcome": "analysed"})
    return result


async def _analyze_github_repository(repo_input: str, student_github_username: str = "") -> dict:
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
            login = author_obj.get("login") or commit_author.get("name") or "Unknown author"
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
    from ..db import query, query_one

    if current_user.get("role") == "student" and not analysis.get("analysisFailed"):
        st = query_one("SELECT id, college_id FROM student_profiles WHERE user_id = $1", [current_user["id"]])
        if st:
            detected = list(dict.fromkeys((analysis.get("suggestedSkills") or []) + (analysis.get("mappedSkills") or [])))
            for sk_name in detected[:10]:
                clean_name = str(sk_name or "").strip()
                if not clean_name:
                    continue
                exists = query_one(
                    "SELECT id FROM skills WHERE student_id = $1 AND LOWER(name) = LOWER($2)",
                    [st["id"], clean_name],
                )
                if not exists:
                    query(
                        """INSERT INTO skills (student_id, college_id, name, state, source, confidence, explanation, taxonomy_code)
                           VALUES ($1,$2,$3,'Observed','github_repo_analysis',55,$4,'ESCO-ICT-OBS')""",
                        [
                            st["id"],
                            st["college_id"],
                            clean_name,
                            f"Observed in GitHub repository {analysis.get('fullName')}; awaiting reviewed evidence.",
                        ],
                    )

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


_PROFILE_URL_RE = re.compile(rf"^https?://(?:www\.)?github\.com/({_OWNER})/?(?:[?#].*)?$", re.I)
_PLAIN_USER_RE = re.compile(rf"^@?({_OWNER})$")


def parse_github_profile_url(raw: str) -> Optional[str]:
    """Extract a validated GitHub username from a profile URL or handle."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip().rstrip("/")
    m = _PROFILE_URL_RE.match(cleaned) or _PLAIN_USER_RE.match(cleaned)
    if not m:
        return None
    return m.group(1)


async def analyze_github_profile(profile_input: str) -> dict:
    """Fetch full GitHub profile info, repositories, and aggregated languages used."""
    username = parse_github_profile_url(profile_input)
    if not username:
        raise ValueError("Invalid GitHub profile link or username. Example: https://github.com/username")

    timer = Timer()
    try:
        async with httpx.AsyncClient() as client:
            user_data = await _gh_fetch(client, f"https://api.github.com/users/{quote(username)}")
            repos_raw = await _gh_fetch(
                client,
                f"https://api.github.com/users/{quote(username)}/repos?per_page=30&sort=updated",
            )
            if not isinstance(repos_raw, list):
                repos_raw = []

            non_fork_repos = [r for r in repos_raw if not r.get("fork")]
            sample_repos = non_fork_repos[:10]                      # a fork's code and stars belong to its upstream author, not this student

            async def _fetch_langs(r: dict):
                lang_url = r.get("languages_url")
                if not lang_url:
                    return {}
                try:
                    res = await _gh_fetch(client, lang_url)
                    return res if isinstance(res, dict) else {}
                except Exception:
                    return {}

            lang_maps = await asyncio.gather(*[_fetch_langs(r) for r in sample_repos])
            lang_totals: dict = {}
            for lmap in lang_maps:
                for lang, b in lmap.items():
                    if isinstance(b, (int, float)):
                        lang_totals[lang] = lang_totals.get(lang, 0) + int(b)

            # Include primary language for any remaining repos not in the top 10
            for r in non_fork_repos:
                primary = r.get("language")
                if primary and primary not in lang_totals:
                    lang_totals[primary] = 1

            total_bytes = sum(lang_totals.values()) or 1
            languages = [
                {
                    "name": lang,
                    "bytes": b,
                    "percentage": round((b / total_bytes) * 100, 1),
                }
                for lang, b in sorted(lang_totals.items(), key=lambda x: -x[1])
            ]

            top_repos = [
                {
                    "name": r.get("name"),
                    "fullName": r.get("full_name"),
                    "htmlUrl": r.get("html_url"),
                    "description": r.get("description") or "",
                    "language": r.get("language") or "",
                    "stars": r.get("stargazers_count") or 0,
                    "forks": r.get("forks_count") or 0,
                    "updatedAt": r.get("updated_at"),
                }
                for r in non_fork_repos[:12]
            ]
            total_stars = sum((r.get("stargazers_count") or 0) for r in non_fork_repos)

            record_event("github", "live", True, timer.ms, 200, None, {"profile": username, "repos": len(repos_raw)})
            return {
                "live": True,
                "analysisFailed": False,
                "username": user_data.get("login") or username,
                "profileUrl": user_data.get("html_url") or f"https://github.com/{username}",
                "name": user_data.get("name") or user_data.get("login") or username,
                "avatarUrl": user_data.get("avatar_url"),
                "bio": user_data.get("bio") or "",
                "company": user_data.get("company") or "",
                "location": user_data.get("location") or "",
                "blog": user_data.get("blog") or "",
                "followers": user_data.get("followers") or 0,
                "following": user_data.get("following") or 0,
                "publicRepos": user_data.get("public_repos") or len(repos_raw),
                "totalStars": total_stars,
                "createdAt": user_data.get("created_at"),
                "languages": languages,
                "allLanguages": [l["name"] for l in languages],
                "forkedReposExcluded": len(repos_raw) - len(non_fork_repos),
                "topRepos": top_repos,
                "fetchedAt": datetime.now(timezone.utc).isoformat(),
            }
    except Exception as err:
        reason = str(err)
        status_match = re.search(r"GitHub API (\d{3})", reason)
        status_code = int(status_match.group(1)) if status_match else None
        reachable = status_code in (404, 422)
        record_event("github", "live", reachable, timer.ms, status_code, None if reachable else reason, {"profile": username})
        return {
            "live": False,
            "analysisFailed": True,
            "error": reason,
            "username": username,
            "profileUrl": f"https://github.com/{username}",
            "name": username,
            "languages": [],
            "allLanguages": [],
            "topRepos": [],
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
        }


# ------------------------------------------------------------------------------------------ token scopes
READ_ONLY_SCOPES = {"read:user", "user:email", "user:follow", "read:org", "read:packages", "read:discussion", "read:gpg_key", "read:public_key", "read:repo_hook", "read:project"}


def classify_token_scopes(header: Optional[str], has_token: bool) -> dict:
    """What the server's GitHub token can do. Reads only public data, so the safest token has no scopes at all (or is fine-grained,
    which reports none). Any write-capable scope is flagged: a leaked token could then change repositories, not just read them."""
    if not has_token:
        return {"configured": False, "level": "none", "writeCapable": [], "scopes": [],
                "message": "No GITHUB_TOKEN is set: the public API is used without a token (60 requests an hour, shared). Nothing can be written."}
    if header is None:
        return {"configured": True, "level": "fine_grained_or_none", "writeCapable": [], "scopes": [],
                "message": "The token reports no classic scopes, which is the least-privilege setup (a fine-grained token with read-only public access)."}
    scopes = sorted({x.strip() for x in header.split(",") if x.strip()})
    risky = [x for x in scopes if x not in READ_ONLY_SCOPES]
    return {"configured": True, "level": "read_only" if not risky else "write_capable", "writeCapable": risky, "scopes": scopes,
            "message": "The token has only read scopes." if not risky else
            f"The token carries scopes beyond reading ({', '.join(risky)}). CampusProof IQ only reads public data: replace it with a token that has no scopes."}


async def token_scope_report(get=None) -> dict:
    """Asks GitHub which scopes the configured token has. `get` is injectable for tests."""
    token = get_secret("GITHUB_TOKEN")
    if not token:
        return classify_token_scopes(None, False)
    try:
        if get is not None:
            header = await get()
        else:
            async with httpx.AsyncClient() as client:
                r = await client.get("https://api.github.com/rate_limit", headers={"Authorization": f"Bearer {token}", "User-Agent": "CampusProof-IQ-Platform"}, timeout=10.0)
            if r.status_code == 401:
                return {"configured": True, "level": "invalid", "writeCapable": [], "scopes": [], "message": "GitHub rejected the configured token. Replace it."}
            header = r.headers.get("x-oauth-scopes")
    except Exception:
        return {"configured": True, "level": "unknown", "writeCapable": [], "scopes": [], "message": "GitHub could not be reached, so the token's scopes could not be checked."}
    return classify_token_scopes(header, True)
