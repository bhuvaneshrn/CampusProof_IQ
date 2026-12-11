"""Who may call what (ED-24). Built from the running application's own routes, so it cannot drift from the code.

For every route we read the dependency tree: a route with no `get_current_user` anywhere is PUBLIC; a route with
`require_roles(...)` is limited to those roles; a route that only needs a login is AUTHENTICATED (any signed-in role).
The purpose columns are a declared policy (what each role may use a record type for) that tests check against the routes.
"""
from typing import Any, Dict, List

from fastapi.routing import APIRoute

from .. import auth

ROLES = ("main_admin", "university_admin", "college_admin", "tnp_officer", "dept_coordinator", "mentor", "recruiter", "student")

# role -> record type -> what that role may do with it. Anything not listed is denied. 'own' = only their own record,
# 'allocated' = students allocated to them, 'department' = their department, 'consented' = students who allowed it.
POLICY: Dict[str, Dict[str, str]] = {
    "student": {"own profile": "read+write own", "own evidence": "read+write own", "own consent": "read+write own", "other students": "none"},
    "mentor": {"student records": "read allocated", "evidence": "verify allocated", "attestations": "decide allocated", "other students": "none"},
    "dept_coordinator": {"student records": "read department", "department reports": "read+export department", "other departments": "none"},
    "tnp_officer": {"student records": "read college", "drives": "manage college", "policies": "manage college", "fairness and audit": "read+review college",
                    "other colleges": "none"},
    "college_admin": {"student records": "read college", "users": "manage college", "audit": "read+export college", "other colleges": "none"},
    "recruiter": {"student records": "read consented, verified fields only", "own drives": "manage own", "other students": "none", "other recruiters": "none"},
    "university_admin": {"colleges": "read own university", "policies": "manage own university", "student records": "none", "other universities": "none"},
    "main_admin": {"platform": "operate", "colleges": "read all, must name one", "audit": "read platform chain"},
}


def _walk(dependant, acc: List[Any]):
    call = getattr(dependant, "call", None)
    if call is not None:
        acc.append(call)
    for d in getattr(dependant, "dependencies", []) or []:
        _walk(d, acc)


def _flatten(routes, prefix: str = ""):
    """FastAPI includes routers lazily; walk into them so every real endpoint is seen with its full path."""
    for r in routes:
        if isinstance(r, APIRoute):
            yield prefix, r
        elif hasattr(r, "include_context") and hasattr(r, "original_router"):
            yield from _flatten(r.original_router.routes, prefix + (r.include_context.prefix or ""))


def route_access(app) -> List[Dict[str, Any]]:
    out = []
    for prefix, r in _flatten(app.routes):
        calls: List[Any] = []
        _walk(r.dependant, calls)
        roles = [set(c.allowed_roles) for c in calls if hasattr(c, "allowed_roles") and c.allowed_roles]
        needs_login = any(c is auth.get_current_user or hasattr(c, "allowed_roles") for c in calls)
        if roles:
            allowed = set.intersection(*roles)
            kind = "role"
        elif needs_login:
            allowed, kind = set(ROLES), "authenticated"
        else:
            allowed, kind = set(), "public"
        for m in sorted(r.methods - {"HEAD", "OPTIONS"}):
            out.append({"method": m, "path": prefix + r.path, "access": kind, "roles": sorted(allowed) if kind == "role" else None})
    return sorted(out, key=lambda x: (x["path"], x["method"]))


def matrix(app) -> Dict[str, Any]:
    routes = route_access(app)
    by_role = {role: sum(1 for r in routes if r["access"] == "authenticated" or (r["access"] == "role" and role in r["roles"])) for role in ROLES}
    return {"roles": ROLES, "policy": POLICY, "routeCount": len(routes), "public": [r for r in routes if r["access"] == "public"],
            "authenticatedOnly": [r for r in routes if r["access"] == "authenticated"], "routesPerRole": by_role}
