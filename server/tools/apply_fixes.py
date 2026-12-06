#!/usr/bin/env python3
"""Safely apply the patched functions to roles_routes.py and student_routes.py.

Run from the server folder:   python tools/apply_fixes.py [--dry-run]

What it does (per target file)
  1. REFUSES to run if the target looks damaged (overwritten by a *_fixes.py file, or too few routes). Restore from git first.
  2. Replaces each top-level function that exists in the fixes file, in place (decorator included).
  3. Appends helper functions/constants that do not exist yet (_audit, public_mock_drive, STAGES).
  4. Adds missing names to the `from ..auth import ...` line.
  5. roles_routes only: rewrites the unsafe `... or 1` / query-param-wins college lookups to resolve_college_id().
  6. Verifies the result parses, writes <file>.bak-before-fixes, then saves.  Safe to run twice.
"""
import ast
import re
import shutil
import sys
from pathlib import Path

ROUTES = Path(__file__).resolve().parent.parent / "app" / "routes"
JOBS = [
    ("roles_routes.py", "roles_routes_fixes.py", {"require_roles", "resolve_college_id", "get_tenant_row"}, True, 20),
    ("student_routes.py", "student_routes_fixes.py", {"require_roles"}, False, 15),
]
COPY_ASSIGNS = {"STAGES"}
SKIP_NAMES = {"router"}

COLLEGE_REWRITES = [
    (r'college_id = current_user\.get\("collegeId"\) or collegeId or 1', 'college_id = resolve_college_id(current_user, collegeId)'),
    (r'college_id = collegeId or current_user\.get\("collegeId"\) or 1', 'college_id = resolve_college_id(current_user, collegeId)'),
    (r'target_college_id = collegeId or current_user\.get\("collegeId"\) or 1', 'target_college_id = resolve_college_id(current_user, collegeId)'),
    (r'college_id = int\(body\["collegeId"\]\) if body\.get\("collegeId"\) else \(current_user\.get\("collegeId"\) or 1\)',
     'college_id = resolve_college_id(current_user, body.get("collegeId"))'),
    (r'college_id = current_user\.get\("collegeId"\) or 1', 'college_id = resolve_college_id(current_user)'),
]


class Refuse(Exception):
    pass


def func_spans(tree):
    out = {}
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            start = min([d.lineno for d in n.decorator_list] + [n.lineno])
            out[n.name] = (start, n.end_lineno, bool(n.decorator_list))
    return out


def check_target(name, src, min_routes):
    if "_get_student_context = None" in src or "DO NOT COPY THIS FILE" in src:
        raise Refuse(f"{name} contains text from a *_fixes.py file - it was overwritten. Restore it from git first.")
    if len(re.findall(r"^router\s*=\s*APIRouter\(", src, flags=re.M)) != 1:
        raise Refuse(f"{name} must contain exactly one `router = APIRouter()` line.")
    n = len(re.findall(r"^@router\.", src, flags=re.M))
    if n < min_routes:
        raise Refuse(f"{name} only has {n} routes (expected at least {min_routes}). It looks truncated/overwritten. Restore it from git first.")


def fix_auth_import(src, needed):
    tree = ast.parse(src)
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.module == "auth" and node.level == 2:
            names = sorted({a.name for a in node.names} | needed)
            lines = src.splitlines()
            lines[node.lineno - 1:node.end_lineno] = [f"from ..auth import {', '.join(names)}"]
            return "\n".join(lines) + "\n"
    lines = src.splitlines()
    last = max(n.end_lineno for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom)))
    lines.insert(last, f"from ..auth import {', '.join(sorted(needed))}")
    return "\n".join(lines) + "\n"


def apply(target: Path, fixes: Path, needed, rewrite_college, min_routes, report):
    src, fsrc = target.read_text(encoding="utf-8"), fixes.read_text(encoding="utf-8")
    check_target(target.name, src, min_routes)
    ftree, flines = ast.parse(fsrc), fsrc.splitlines()
    tspans = func_spans(ast.parse(src))
    replaced, appended = [], []
    lines = src.splitlines()

    for n in ftree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            fstart = min([d.lineno for d in n.decorator_list] + [n.lineno])
            block = flines[fstart - 1:n.end_lineno]
            if n.name in tspans:
                replaced.append((tspans[n.name][0], tspans[n.name][1], block, n.name))
            else:
                appended.append((n.name, block))
        elif isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name):
            nm = n.targets[0].id
            if nm in COPY_ASSIGNS and not re.search(rf"^{nm}\s*=", src, flags=re.M):
                appended.append((nm, flines[n.lineno - 1:n.end_lineno]))

    for start, end, block, name in sorted(replaced, reverse=True):          # bottom-up keeps line numbers valid
        lines[start - 1:end] = block
    out = "\n".join(lines) + "\n"
    for name, block in appended:
        out += "\n\n" + "\n".join(block) + "\n"
    out = fix_auth_import(out, needed)

    rewrites = 0
    if rewrite_college:
        for pat, repl in COLLEGE_REWRITES:
            out, k = re.subn(pat, repl, out)
            rewrites += k
    ast.parse(out)                                                          # must still be valid Python
    report.append(f"{target.name}: replaced {len(replaced)} function(s) {[r[3] for r in sorted(replaced, key=lambda x: x[0])]}, "
                  f"appended {[a[0] for a in appended]}, college-lookup rewrites: {rewrites}")
    leftovers = [i + 1 for i, l in enumerate(out.splitlines()) if re.search(r"or 1\b", l) and "collegeId" in l]
    if leftovers:
        report.append(f"  WARNING: lines still using a college fallback: {leftovers} - review by hand")
    return out


def main():
    dry = "--dry-run" in sys.argv
    report, results = [], []
    try:
        for tname, fname, needed, rewrite, min_routes in JOBS:
            target, fixes = ROUTES / tname, ROUTES / fname
            if not target.exists() or not fixes.exists():
                raise Refuse(f"Missing {target if not target.exists() else fixes}")
            results.append((target, apply(target, fixes, needed, rewrite, min_routes, report)))
    except Refuse as err:
        print("REFUSED:", err); print("Nothing was changed."); sys.exit(1)
    for line in report:
        print(line)
    if dry:
        print("\n--dry-run: no files written."); return
    for target, out in results:
        shutil.copy2(target, str(target) + ".bak-before-fixes")
        target.write_text(out, encoding="utf-8")
    print("\nDone. Backups: *.bak-before-fixes. Restart the server and run the smoke tests.")


if __name__ == "__main__":
    main()