#!/usr/bin/env python3
"""Apply the performance changes to the real route files.   Run from the server folder:
      python tools/apply_perf.py [--dry-run]
1. Replaces student_dashboard (student_routes.py) and get_me + get_colleges (auth_routes.py) with the round-trip-optimised versions.
2. Converts route handlers from `async def` (which BLOCK the event loop when they call the synchronous DB layer) to plain `def`
   (FastAPI runs them in a worker thread). Any `await f(x)` inside becomes `from_thread.run(partial(f, x))` so AI/GitHub/file awaits keep working.
   Handlers it cannot convert safely are left untouched and listed.
Refuses (changing nothing) on damaged files. Backups: <file>.bak-before-perf. Safe to run twice."""
import ast
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from apply_fixes import Refuse, func_spans  # noqa: E402

ROUTES = Path(__file__).resolve().parent.parent / "app" / "routes"
FIXES = "perf_routes_fixes.py"
JOBS = {"student_routes.py": ({"student_dashboard"}, set(), 15), "auth_routes.py": ({"get_me", "get_colleges"}, {"_COLLEGES_CACHE"}, 5)}


def check(name, src, min_routes):
    if "DO NOT COPY THIS FILE" in src or "_get_student_context = None" in src:
        raise Refuse(f"{name} contains text from a *_fixes.py file - restore it from git first.")
    if len(re.findall(r"^router\s*=\s*APIRouter\(", src, flags=re.M)) != 1:
        raise Refuse(f"{name} must contain exactly one `router = APIRouter()` line.")
    n = len(re.findall(r"^@router\.", src, flags=re.M))
    if n < min_routes:
        raise Refuse(f"{name} only has {n} routes (expected >= {min_routes}) - looks damaged; restore it from git first.")


def replace_functions(src, fixes_src, names, assigns):
    ftree, flines = ast.parse(fixes_src), fixes_src.splitlines()
    spans, lines, done = func_spans(ast.parse(src)), src.splitlines(), []
    blocks = {}
    for n in ftree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in names:
            blocks[n.name] = flines[min([d.lineno for d in n.decorator_list] + [n.lineno]) - 1:n.end_lineno]
    for name in names:
        if name not in blocks:
            raise Refuse(f"{FIXES} has no function {name}")
        if name not in spans:
            raise Refuse(f"target has no function {name} to replace")
    for name in sorted(names, key=lambda k: spans[k][0], reverse=True):
        lines[spans[name][0] - 1:spans[name][1]] = blocks[name]; done.append(name)
    out = "\n".join(lines) + "\n"
    for n in ftree.body:
        if isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id in assigns \
                and not re.search(rf"^{n.targets[0].id}\s*=", out, flags=re.M):
            out += "\n\n" + "\n".join(flines[n.lineno - 1:n.end_lineno]) + "\n"
    return out, done


def to_sync(src):
    tree, data = ast.parse(src), src.encode("utf-8")
    starts = [0]
    for ln in data.splitlines(keepends=True):
        starts.append(starts[-1] + len(ln))
    off = lambda line, col: starts[line - 1] + col                                  # noqa: E731  (ast columns are UTF-8 byte offsets)
    edits, converted, skipped, used_from_thread, used_partial = [], [], [], False, False
    for fn in tree.body:
        if not isinstance(fn, ast.AsyncFunctionDef):
            continue
        if not any(isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute) and isinstance(d.func.value, ast.Name) and d.func.value.id == "router"
                   or isinstance(d, ast.Attribute) and isinstance(d.value, ast.Name) and d.value.id == "router" for d in fn.decorator_list):
            continue
        inner_defs = [n for n in ast.walk(fn) if n is not fn and isinstance(n, (ast.AsyncFunctionDef, ast.AsyncFor, ast.AsyncWith))]
        awaits = [n for n in ast.walk(fn) if isinstance(n, ast.Await)]
        if inner_defs:
            skipped.append((fn.name, "async for/with or nested async def")); continue
        if any(not isinstance(a.value, ast.Call) for a in awaits):
            skipped.append((fn.name, "await of a non-call")); continue
        if any(isinstance(m, ast.Await) for a in awaits for m in ast.walk(a.value)):
            skipped.append((fn.name, "nested await")); continue
        fn_edits = []
        start = off(fn.lineno, fn.col_offset)
        m = re.match(rb"async\s+(?=def\b)", data[start:])
        if not m:
            skipped.append((fn.name, "could not locate 'async def'")); continue
        fn_edits.append((start, start + m.end(), b""))
        for a in awaits:
            call = a.value
            seg = lambda node: ast.get_source_segment(src, node)                      # noqa: E731
            args = [seg(x) for x in call.args] + [f"{k.arg}={seg(k.value)}" if k.arg else f"**{seg(k.value)}" for k in call.keywords]
            text = f"from_thread.run({seg(call.func)})" if not args else f"from_thread.run(partial({seg(call.func)}, {', '.join(args)}))"
            used_partial |= bool(args); used_from_thread = True
            fn_edits.append((off(a.lineno, a.col_offset), off(a.end_lineno, a.end_col_offset), text.encode("utf-8")))
        edits += fn_edits; converted.append(fn.name)
    if converted:
        need = []
        if used_partial and not re.search(r"^from functools import .*\bpartial\b", src, flags=re.M):
            need.append("from functools import partial")
        if used_from_thread and not re.search(r"^from anyio import .*\bfrom_thread\b", src, flags=re.M):
            need.append("from anyio import from_thread")
        if need:
            last = max(n.end_lineno for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom)))
            pos = starts[last] if last < len(starts) else len(data)
            edits.append((pos, pos, ("\n".join(need) + "\n").encode()))
        buf = bytearray(data)
        for s_, e_, t_ in sorted(edits, key=lambda x: (x[0], x[1]), reverse=True):
            buf[s_:e_] = t_
        out = buf.decode("utf-8")
        new_tree = ast.parse(out)
        for n in new_tree.body:
            if isinstance(n, ast.AsyncFunctionDef) and n.name in converted:
                raise Refuse(f"internal error converting {n.name}")
            if isinstance(n, ast.FunctionDef) and n.name in converted and any(isinstance(x, ast.Await) for x in ast.walk(n)):
                raise Refuse(f"internal error: await left in {n.name}")
        return out, converted, skipped
    return src, converted, skipped


def main():
    dry, report, results = "--dry-run" in sys.argv, [], {}
    try:
        fixes_path = ROUTES / FIXES
        if not fixes_path.exists():
            raise Refuse(f"Missing {fixes_path}")
        fixes_src = fixes_path.read_text(encoding="utf-8")
        files = [p for p in sorted(ROUTES.glob("*.py")) if not p.name.endswith("_fixes.py") and p.name != "__init__.py"]
        for p in files:
            src = p.read_text(encoding="utf-8")
            if p.name in JOBS:
                names, assigns, min_routes = JOBS[p.name]
                check(p.name, src, min_routes)
                src, done = replace_functions(src, fixes_src, names, assigns)
                report.append(f"{p.name}: replaced {sorted(done)}")
            src, conv, skipped = to_sync(src)
            ast.parse(src)
            report.append(f"{p.name}: async->sync {len(conv)} handler(s)" + (f"; LEFT ASYNC {skipped}" if skipped else ""))
            results[p] = src
    except Refuse as err:
        print("REFUSED:", err); print("Nothing was changed."); sys.exit(1)
    print("\n".join(report))
    if dry:
        print("\n--dry-run: no files written."); return
    for p, src in results.items():
        if p.read_text(encoding="utf-8") != src:
            shutil.copy2(p, str(p) + ".bak-before-perf"); p.write_text(src, encoding="utf-8")
    print("\nDone. Backups: *.bak-before-perf. Restart the server.")


if __name__ == "__main__":
    main()