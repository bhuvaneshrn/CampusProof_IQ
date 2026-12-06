import ast, shutil, subprocess, sys, textwrap
from pathlib import Path
import pytest
from conftest import ROOT

HEADER = "import json\nfrom typing import Any, Dict, Optional\nfrom fastapi import APIRouter, Depends, HTTPException, Query\nfrom ..auth import require_roles\nfrom ..db import query, query_all, query_one, safe_json_parse\nfrom ..services.audit import log_audit\n\nrouter = APIRouter()\n\n"

def dummy_routes(n, prefix): return "".join(f'@router.get("/{prefix}{i}")\nasync def {prefix}{i}(current_user: dict = Depends(require_roles("x"))):\n    return {{"i": {i}}}\n\n\n' for i in range(n))

ROLES_OLD = HEADER + dummy_routes(22, "filler") + textwrap.dedent('''
    @router.post("/tnp/drives/{drive_id}/approve")
    async def approve_drive(drive_id: int, current_user: dict = Depends(require_roles("tnp_officer"))):
        query("UPDATE drives SET status = 'approved' WHERE id = $1", [drive_id])   # OLD: no tenant check
        return {"message": "old"}


    @router.get("/tnp/workspace")
    async def tnp_workspace(collegeId: Optional[int] = Query(None), current_user: dict = Depends(require_roles("tnp_officer"))):
        college_id = current_user.get("collegeId") or collegeId or 1
        return {}


    @router.get("/college-admin/workspace")
    async def college_admin_workspace(collegeId: Optional[int] = Query(None), current_user: dict = Depends(require_roles("college_admin"))):
        college_id = collegeId or current_user.get("collegeId") or 1
        return {}


    @router.get("/reports/naac-pdf")
    async def naac_pdf(collegeId: Optional[int] = Query(None), current_user: dict = Depends(require_roles("tnp_officer"))):
        target_college_id = collegeId or current_user.get("collegeId") or 1
        return {}


    @router.post("/college-admin/mock-drives", status_code=201)
    async def create_mock_drive(body: Dict[str, Any], current_user: dict = Depends(require_roles("college_admin"))):
        college_id = int(body["collegeId"]) if body.get("collegeId") else (current_user.get("collegeId") or 1)
        return {}


    @router.get("/dept/workspace")
    async def dept_workspace(current_user: dict = Depends(require_roles("dept_coordinator"))):
        college_id = current_user.get("collegeId") or 1
        return {}
''')
for name in ("decide_ai_approval", "decide_appeal", "update_recruiter_status", "evaluate_mentor_request", "record_interview_feedback", "add_shortlist"):
    ROLES_OLD += f'\n\n@router.post("/old/{name}")\nasync def {name}(current_user: dict = Depends(require_roles("tnp_officer"))):\n    return {{"old": True}}\n'

STUDENT_OLD = HEADER.replace("from ..auth import require_roles\n", "from ..auth import require_roles\nfrom datetime import datetime, timezone\n") + "def _get_student_context(uid):\n    return None, None, None\n\n\n" + dummy_routes(16, "s")
for name, path in (("export_privacy", "privacy/export"), ("update_project_nda", "projects/{project_id}/nda"), ("reverify_skill", "skills/{skill_id}/reverify"),
                   ("delete_appeal", "appeals/{appeal_id}"), ("get_mock_drives", "mock-drives"), ("submit_mock_drive", "mock-drives/{mock_drive_id}/submit")):
    STUDENT_OLD += f'\n\n@router.get("/{path}")\nasync def {name}(current_user: dict = Depends(require_roles("student"))):\n    return {{"old": True}}\n'


@pytest.fixture
def tree(tmp_path):
    (tmp_path / "tools").mkdir(); (tmp_path / "app" / "routes").mkdir(parents=True)
    shutil.copy(ROOT / "tools" / "apply_fixes.py", tmp_path / "tools")
    for f in ("roles_routes_fixes.py", "student_routes_fixes.py"): shutil.copy(ROOT / "app" / "routes" / f, tmp_path / "app" / "routes")
    (tmp_path / "app" / "routes" / "roles_routes.py").write_text(ROLES_OLD); (tmp_path / "app" / "routes" / "student_routes.py").write_text(STUDENT_OLD)
    return tmp_path

def run(tree, *args): return subprocess.run([sys.executable, "tools/apply_fixes.py", *args], cwd=tree, capture_output=True, text=True)
def funcs(path): return {n.name: n for n in ast.parse(Path(path).read_text()).body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}


def test_applies_replaces_in_place_without_duplicating_or_losing_routes(tree):
    r = run(tree); assert r.returncode == 0, r.stdout + r.stderr
    for fname in ("roles_routes.py", "student_routes.py"):
        src = (tree / "app/routes" / fname).read_text(); ast.parse(src)
        assert src.count("router = APIRouter()") == 1 and "DO NOT COPY" not in src and "_get_student_context = None" not in src
        names = [n.name for n in ast.parse(src).body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
        assert len(names) == len(set(names)), "duplicate function definitions"
    roles = (tree / "app/routes/roles_routes.py").read_text()
    assert roles.count("@router.") == ROLES_OLD.count("@router.")                       # no route lost, none added
    assert 'return {"old": True}' not in roles and "get_tenant_row(current_user, \"drives\", drive_id)" in roles
    assert "def _audit(" in roles and re_has(roles, r"^STAGES = ")                       # helpers appended
    student = (tree / "app/routes/student_routes.py").read_text()
    assert student.count("@router.") == STUDENT_OLD.count("@router.") and "def public_mock_drive(" in student
    assert "def _get_student_context(" in student                                        # original helper preserved
    assert 'return {"old": True}' not in student

def re_has(text, pat):
    import re; return bool(re.search(pat, text, flags=re.M))

def test_import_line_extended_and_college_lookups_rewritten(tree):
    run(tree); roles = (tree / "app/routes/roles_routes.py").read_text()
    assert "from ..auth import get_tenant_row, require_roles, resolve_college_id" in roles
    assert "or 1" not in roles
    assert roles.count("resolve_college_id(current_user, collegeId)") == 3               # tnp_workspace, college_admin_workspace, naac
    assert 'resolve_college_id(current_user, body.get("collegeId"))' in roles and "college_id = resolve_college_id(current_user)\n" in roles

def test_backup_written_and_second_run_is_stable(tree):
    run(tree); assert (tree / "app/routes/roles_routes.py.bak-before-fixes").read_text() == ROLES_OLD
    first = (tree / "app/routes/roles_routes.py").read_text()
    r = run(tree); assert r.returncode == 0
    assert (tree / "app/routes/roles_routes.py").read_text() == first                    # idempotent

def test_refuses_file_overwritten_by_fixes_file_the_real_incident(tree):
    shutil.copy(tree / "app/routes/student_routes_fixes.py", tree / "app/routes/student_routes.py")        # what happened to you
    before_roles = (tree / "app/routes/roles_routes.py").read_text()
    r = run(tree)
    assert r.returncode == 1 and "REFUSED" in r.stdout and "Nothing was changed" in r.stdout
    assert (tree / "app/routes/roles_routes.py").read_text() == before_roles               # NOTHING written, even the healthy file
    assert not list((tree / "app/routes").glob("*.bak*"))

def test_refuses_truncated_file_and_double_router(tree):
    (tree / "app/routes/roles_routes.py").write_text(HEADER + dummy_routes(3, "f"))
    assert run(tree).returncode == 1
    (tree / "app/routes/roles_routes.py").write_text(ROLES_OLD + "\nrouter = APIRouter()\n")
    r = run(tree); assert r.returncode == 1 and "exactly one" in r.stdout

def test_dry_run_changes_nothing(tree):
    r = run(tree, "--dry-run"); assert r.returncode == 0 and "no files written" in r.stdout
    assert (tree / "app/routes/roles_routes.py").read_text() == ROLES_OLD and (tree / "app/routes/student_routes.py").read_text() == STUDENT_OLD


def test_marker_guard_alone_refuses_even_when_route_count_is_fine(tree):
    """A file with plenty of routes but pasted fixes-file text must still be refused (independent of route count)."""
    (tree / "app/routes/student_routes.py").write_text(STUDENT_OLD + "\n_get_student_context = None  # pasted by mistake\n")
    r = run(tree)
    assert r.returncode == 1 and "overwritten" in r.stdout and "Nothing was changed" in r.stdout