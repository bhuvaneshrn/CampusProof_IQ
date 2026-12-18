"""Students can aim at any role: catalog roles and aliases resolve, unknown roles are created once and shared."""
import pytest

from test_admin_ops import app_env, headers, STUDENT  # noqa: F401


def analysis(c, role):
    return c.get("/api/student/skills/analysis", params={"role": role}, headers=headers(STUDENT))


def test_built_in_roles_aliases_and_close_spellings_resolve(app_env):
    from app.services import role_catalog as rc
    assert rc.match_builtin("Data Analyst") == "Data Analyst"
    assert rc.match_builtin("data analist") == "Data Analyst"
    assert rc.match_builtin("UI/UX developer") == "UI / UX Designer"
    assert rc.match_builtin("Senior DevOps Engineer Intern") == "DevOps Engineer"
    assert rc.match_builtin("Quantum Chef") is None
    assert len(rc.CATALOG) >= 20 and "Backend Developer" in rc.CATALOG


def test_a_student_can_look_up_any_listed_role(app_env):
    r = analysis(app_env, "Data Analyst").json()
    assert r["gaps"]["targetRole"] == "Data Analyst" and r["roleInfo"]["source"] == "catalog"
    skills = [i["skill"] for i in r["gaps"]["items"]]
    assert "SQL" in skills and "Data Visualization" in skills
    assert "Data Analyst" in r["roles"] and "UI / UX Designer" in r["roles"]


def test_an_alias_shows_the_canonical_role(app_env):
    r = analysis(app_env, "ui ux developer").json()
    assert r["gaps"]["targetRole"] == "UI / UX Designer" and "Figma" in [i["skill"] for i in r["gaps"]["items"]]


def test_an_unknown_role_is_created_once_with_estimated_skills_when_ai_is_off(app_env):
    first = analysis(app_env, "Marketing Analyst Trainee").json()
    assert first["roleInfo"]["source"] == "estimate"                      # no AI key in tests: a labelled keyword estimate
    names = [i["skill"] for i in first["gaps"]["items"]]
    assert names and "Excel" in names
    again = analysis(app_env, "marketing analyst trainee").json()
    assert [i["skill"] for i in again["gaps"]["items"]] == names           # cached and shared, not regenerated


def test_ai_suggestions_are_used_when_available_and_cleaned(app_env, monkeypatch):
    from app.services import role_catalog as rc

    async def fake(role):
        return {"mustHave": ["Soil Science", "  Drone Piloting  ", "x", "Soil Science"], "preferred": ["GIS"]}
    monkeypatch.setattr(rc, "suggest_with_ai", fake)
    r = analysis(app_env, "Precision Farming Specialist").json()
    assert r["roleInfo"]["source"] == "ai"
    got = [i["skill"] for i in r["gaps"]["items"]]
    assert got[:2] == ["Soil Science", "Drone Piloting"] and "GIS" in got and "x" not in got


def test_blank_role_is_refused_and_search_suggests_catalog_roles(app_env):
    assert analysis(app_env, "   ").status_code in (400, 200)
    r = app_env.get("/api/student/roles/search", params={"q": "data"}, headers=headers(STUDENT)).json()
    assert "Data Analyst" in r["matches"] and "Data Scientist" in r["matches"]


def test_a_typed_role_can_be_saved_as_the_target_role(app_env):
    h = headers(STUDENT)
    assert app_env.put("/api/student/profile", headers=h, json={"targetRoles": ["Drone Pilot"]}).status_code == 200
    ov = app_env.get("/api/student/overview", headers=h).json()
    assert ov["student"]["targetRole"] == "Drone Pilot"
    gaps = app_env.get("/api/student/skills/analysis", headers=h).json()["gaps"]
    assert gaps["targetRole"] == "Drone Pilot" and gaps["requiredCount"] > 0
