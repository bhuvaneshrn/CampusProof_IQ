"""LeetCode ingestion (ED-01). Reads the public solved-problem count for a username the student gave, from LeetCode's public GraphQL
endpoint. Nothing else is read and nothing needs the student's password.

What this proves: that the username exists and the count is what LeetCode shows today. It does NOT prove the student owns that
account (LeetCode offers no way to check that without their sign-in), so the count is labelled 'fetched from a public profile',
never 'verified'. A count typed in by hand stays 'self-reported'.
"""
import re
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import httpx

USER_RE = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
URL_RE = re.compile(r"^https?://(?:www\.)?leetcode\.com/(?:u/)?([A-Za-z0-9_.-]{1,40})/?$", re.I)
QUERY = "query u($username: String!) { matchedUser(username: $username) { username submitStats: submitStatsGlobal { acSubmissionNum { difficulty count } } } }"


class LeetCodeError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def parse_username(raw: str) -> str:
    text = (raw or "").strip()
    m = URL_RE.match(text)
    name = m.group(1) if m else text.lstrip("@")
    if not USER_RE.match(name):
        raise LeetCodeError("Enter your LeetCode username or profile link, for example https://leetcode.com/u/yourname.", 400)
    return name


def parse_response(data: Dict[str, Any], username: str) -> Dict[str, Any]:
    user = ((data or {}).get("data") or {}).get("matchedUser")
    if not user:
        raise LeetCodeError("That LeetCode account was not found.", 404)
    rows = (((user.get("submitStats") or {}).get("acSubmissionNum")) or [])
    by = {str(r.get("difficulty")).lower(): int(r.get("count") or 0) for r in rows if isinstance(r, dict)}
    if "all" not in by:
        raise LeetCodeError("LeetCode returned no solved-problem figures for that account (the profile may be private).", 502)
    return {"username": user.get("username") or username, "solved": by["all"], "easy": by.get("easy"), "medium": by.get("medium"), "hard": by.get("hard"),
            "fetchedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "source": "leetcode.com public profile"}


def fetch(username: str, post=None) -> Dict[str, Any]:
    """`post` is injectable for tests; the default is a real HTTPS call with a short timeout."""
    def real(payload):
        r = httpx.post("https://leetcode.com/graphql", json=payload, timeout=10.0, headers={"Content-Type": "application/json", "Referer": "https://leetcode.com", "User-Agent": "CampusProof-IQ"})
        if r.status_code >= 400:
            raise LeetCodeError(f"LeetCode answered with status {r.status_code}.", 502)
        return r.json()
    try:
        data = (post or real)({"query": QUERY, "variables": {"username": username}})
    except LeetCodeError:
        raise
    except Exception:
        raise LeetCodeError("LeetCode could not be reached just now. Try again shortly, or enter the count by hand (it will be marked self-reported).", 502)
    return parse_response(data, username)
