"""ED-01: the resume comes from the profile alone, outside numbers say where they came from, and other people's code is never the student's."""
import asyncio

import pytest

from test_student_portal import client, h, ok, RAHUL, sid_of  # noqa: F401


# ---------- GitHub profile ingestion ----------

def _fake_gh(monkeypatch):
    from app.services import github
    repos = [
        {"name": "mine", "full_name": "stu/mine", "html_url": "u1", "language": "Python", "stargazers_count": 3, "forks_count": 0, "fork": False, "languages_url": "L1"},
        {"name": "borrowed", "full_name": "stu/borrowed", "html_url": "u2", "language": "Rust", "stargazers_count": 90000, "forks_count": 5, "fork": True, "languages_url": "L2"},
    ]

    async def fake(client, url):
        if url.endswith("/users/stu"):
            return {"login": "stu", "public_repos": 2, "followers": 1}
        if "/repos" in url:
            return repos
        return {"L1": {"Python": 1000}, "L2": {"Rust": 999999}}[url]
    monkeypatch.setattr(github, "_gh_fetch", fake)
    return github


def test_forked_repositories_are_not_counted_as_the_students_work(monkeypatch):
    gh = _fake_gh(monkeypatch)
    p = asyncio.run(gh.analyze_github_profile("stu"))
    assert p["allLanguages"] == ["Python"] and p["totalStars"] == 3 and p["forkedReposExcluded"] == 1
    assert [r["name"] for r in p["topRepos"]] == ["mine"]


def test_a_student_with_only_forks_gets_no_languages_not_someone_elses(monkeypatch):
    from app.services import github

    async def fake(client, url):
        if url.endswith("/users/stu"):
            return {"login": "stu"}
        if "/repos" in url:
            return [{"name": "f", "language": "Go", "fork": True, "stargazers_count": 10, "languages_url": "L"}]
        return {"Go": 5000}
    monkeypatch.setattr(github, "_gh_fetch", fake)
    p = asyncio.run(github.analyze_github_profile("stu"))
    assert p["allLanguages"] == [] and p["totalStars"] == 0 and p["topRepos"] == []


def test_a_failed_github_lookup_links_nothing(client, monkeypatch):
    from app.db import query, query_one
    from app.services import github
    sid = sid_of(RAHUL)
    query("UPDATE student_profiles SET consent_json = '{\"githubReadOnly\": true, \"aiProfiling\": true}', github_username = 'before' WHERE id = $1", [sid])

    async def boom(client, url):
        raise RuntimeError("GitHub API 404: Not Found")
    monkeypatch.setattr(github, "_gh_fetch", boom)
    r = client.post("/api/student/github/profile", headers=h(RAHUL), json={"username": "ghost-user"})
    assert r.status_code == 404, r.text
    assert query_one("SELECT github_username FROM student_profiles WHERE id = $1", [sid])["github_username"] == "before"


# ---------- LeetCode ----------

def test_leetcode_parsing_and_error_cases():
    from app.services import leetcode as lc
    assert lc.parse_username("https://leetcode.com/u/some.user/") == "some.user" and lc.parse_username("@abc") == "abc"
    with pytest.raises(lc.LeetCodeError):
        lc.parse_username("not a name!")
    good = {"data": {"matchedUser": {"username": "abc", "submitStats": {"acSubmissionNum": [{"difficulty": "All", "count": 42}, {"difficulty": "Easy", "count": 30}, {"difficulty": "Medium", "count": 10}, {"difficulty": "Hard", "count": 2}]}}}}
    assert lc.fetch("abc", post=lambda p: good)["solved"] == 42
    with pytest.raises(lc.LeetCodeError) as e:
        lc.fetch("abc", post=lambda p: {"data": {"matchedUser": None}})
    assert e.value.status == 404
    with pytest.raises(lc.LeetCodeError) as e:
        lc.fetch("abc", post=lambda p: {"data": {"matchedUser": {"username": "abc", "submitStats": None}}})
    assert e.value.status == 502

    def down(_):
        raise ConnectionError("no network")
    with pytest.raises(lc.LeetCodeError) as e:
        lc.fetch("abc", post=down)
    assert e.value.status == 502 and "self-reported" in str(e.value)


def test_leetcode_sync_records_the_source_and_a_typed_number_resets_it(client, monkeypatch):
    from app.db import query_one
    from app.services import leetcode as lc
    sid = sid_of(RAHUL)
    monkeypatch.setattr(lc, "fetch", lambda u, post=None: {"username": u, "solved": 120, "easy": 70, "medium": 40, "hard": 10, "fetchedAt": "2026-06-01T00:00:00+00:00", "source": "x"})
    ok(client.post("/api/student/leetcode/sync", headers=h(RAHUL), json={"username": "https://leetcode.com/u/rahul99"}))
    row = query_one("SELECT leetcode_username, leetcode_solved, leetcode_source, leetcode_synced_at FROM student_profiles WHERE id = $1", [sid])
    assert (row["leetcode_username"], row["leetcode_solved"], row["leetcode_source"]) == ("rahul99", 120, "fetched") and row["leetcode_synced_at"]
    gen = ok(client.post("/api/student/resume/generate", headers=h(RAHUL), json={}))["resume"]
    line = next(a for a in gen["achievements"] if "LeetCode" in a)
    assert "120" in line and "fetched from their public LeetCode profile" in line and "not verified" in line
    ok(client.put("/api/student/profile", headers=h(RAHUL), json={"leetcodeSolved": 500}))
    row = query_one("SELECT leetcode_solved, leetcode_source, leetcode_synced_at FROM student_profiles WHERE id = $1", [sid])
    assert (row["leetcode_solved"], row["leetcode_source"]) == (500, "self_reported") and row["leetcode_synced_at"] is None
    assert "self-reported" in next(a for a in ok(client.post("/api/student/resume/generate", headers=h(RAHUL), json={}))["resume"]["achievements"] if "LeetCode" in a)


def test_leetcode_sync_failure_changes_nothing_and_is_not_silent(client, monkeypatch):
    from app.db import query, query_one
    from app.services import leetcode as lc
    sid = sid_of(RAHUL)
    query("UPDATE student_profiles SET leetcode_solved = 7, leetcode_source = 'self_reported' WHERE id = $1", [sid])

    def nope(u, post=None):
        raise lc.LeetCodeError("That LeetCode account was not found.", 404)
    monkeypatch.setattr(lc, "fetch", nope)
    assert client.post("/api/student/leetcode/sync", headers=h(RAHUL), json={"username": "nobody"}).status_code == 404
    assert client.post("/api/student/leetcode/sync", headers=h(RAHUL), json={"username": "bad name!"}).status_code == 400
    assert query_one("SELECT leetcode_solved FROM student_profiles WHERE id = $1", [sid])["leetcode_solved"] == 7


# ---------- resume from the profile alone ----------

def test_resume_is_built_from_the_profile_with_no_uploaded_resume(client):
    from app.db import query, query_one
    sid = sid_of(RAHUL)
    query("UPDATE student_profiles SET resume_text = NULL, resume_file_url = NULL, generated_resume_json = NULL WHERE id = $1", [sid])
    gen = ok(client.post("/api/student/resume/generate", headers=h(RAHUL), json={}))["resume"]
    assert gen["education"] and gen["verifiedSkills"] is not None and gen.get("groundedAt")
    pdf = client.get("/api/student/resume/pdf", headers=h(RAHUL))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert query_one("SELECT resume_file_url FROM student_profiles WHERE id = $1", [sid])["resume_file_url"] is None      # nothing was uploaded or invented


def test_empty_target_roles_are_not_filled_with_an_invented_role(client):
    from app.db import query_one
    before = query_one("SELECT target_roles_json FROM student_profiles WHERE id = $1", [sid_of(RAHUL)])["target_roles_json"]
    assert client.put("/api/student/profile", headers=h(RAHUL), json={"targetRoles": []}).status_code == 400
    assert query_one("SELECT target_roles_json FROM student_profiles WHERE id = $1", [sid_of(RAHUL)])["target_roles_json"] == before
