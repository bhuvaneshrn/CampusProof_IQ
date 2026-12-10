"""Executes submitted code in an isolated sandbox and checks it against test cases.

The sandbox is a Piston-compatible execution service (https://github.com/engineer-man/piston), configured with
CODE_RUNNER_URL (for example http://piston:2000 when it runs as the `coderunner` Compose profile). Code never runs inside
the API process. When no runner is configured, or it cannot be reached, callers get RunnerUnavailable and must not score:
a coding answer is marked only by executing it.

Programs read the test input from standard input and print the answer to standard output. An answer passes a test when
its output equals the expected output after trimming trailing whitespace on every line and at the end.
"""
import os
from typing import Any, Dict, List, Optional

import httpx

LANGUAGES: Dict[str, Dict[str, str]] = {
    "python": {"label": "Python 3", "piston": "python", "file": "main.py"},
    "javascript": {"label": "JavaScript (Node.js)", "piston": "javascript", "file": "main.js"},
    "java": {"label": "Java", "piston": "java", "file": "Main.java"},
    "cpp": {"label": "C++", "piston": "c++", "file": "main.cpp"},
    "c": {"label": "C", "piston": "c", "file": "main.c"},
}
RUN_TIMEOUT_MS = 3000
COMPILE_TIMEOUT_MS = 10000
MAX_OUTPUT = 4000


class RunnerUnavailable(RuntimeError):
    """The execution service is not configured or did not answer; nothing may be scored."""


def runner_url() -> str:
    return (os.getenv("CODE_RUNNER_URL") or "").strip().rstrip("/")


def status() -> Dict[str, Any]:
    url = runner_url()
    return {"configured": bool(url), "languages": [{"id": k, "label": v["label"]} for k, v in LANGUAGES.items()],
            "message": None if url else "Code execution is not configured on this server (CODE_RUNNER_URL). Coding answers cannot be "
                                        "run or machine-scored until an administrator enables the sandbox; concept questions still work."}


def normalise(text: Optional[str]) -> str:
    return "\n".join(line.rstrip() for line in str(text or "").replace("\r\n", "\n").split("\n")).rstrip()


def execute(language: str, code: str, stdin: str = "", client: Optional[httpx.Client] = None) -> Dict[str, Any]:
    """Run one program once. Returns stdout/stderr/exit code; raises RunnerUnavailable when the sandbox is unusable."""
    lang = LANGUAGES.get(language)
    if not lang:
        raise ValueError(f"Unsupported language: {language}")
    url = runner_url()
    if not url:
        raise RunnerUnavailable(status()["message"])
    body = {"language": lang["piston"], "version": "*", "files": [{"name": lang["file"], "content": code}], "stdin": stdin or "",
            "run_timeout": RUN_TIMEOUT_MS, "compile_timeout": COMPILE_TIMEOUT_MS, "compile_memory_limit": -1, "run_memory_limit": -1}
    own = client is None
    client = client or httpx.Client(timeout=30.0)
    try:
        resp = client.post(f"{url}/api/v2/execute", json=body)
    except httpx.HTTPError as err:
        raise RunnerUnavailable(f"The code execution service could not be reached ({type(err).__name__}). Try again later.")
    finally:
        if own:
            client.close()
    if resp.status_code >= 500:
        raise RunnerUnavailable(f"The code execution service failed (HTTP {resp.status_code}). Try again later.")
    data = resp.json() if resp.content else {}
    if resp.status_code >= 400:
        return {"ok": False, "stdout": "", "stderr": str(data.get("message") or resp.text)[:MAX_OUTPUT], "exitCode": None,
                "phase": "request", "timedOut": False}
    compile_ = data.get("compile") or {}
    if compile_ and (compile_.get("code") not in (0, None) or compile_.get("signal")):
        return {"ok": False, "stdout": "", "stderr": str(compile_.get("stderr") or compile_.get("output") or "Compilation failed")[:MAX_OUTPUT],
                "exitCode": compile_.get("code"), "phase": "compile", "timedOut": compile_.get("signal") == "SIGKILL"}
    run = data.get("run") or {}
    return {"ok": run.get("code") == 0 and not run.get("signal"), "stdout": str(run.get("stdout") or "")[:MAX_OUTPUT],
            "stderr": str(run.get("stderr") or "")[:MAX_OUTPUT], "exitCode": run.get("code"), "phase": "run",
            "timedOut": run.get("signal") == "SIGKILL"}


def run_tests(language: str, code: str, tests: List[Dict[str, Any]], reveal_hidden: bool = False) -> List[Dict[str, Any]]:
    """Run the program against every test. Hidden tests report pass/fail only (unless reveal_hidden)."""
    out = []
    with httpx.Client(timeout=30.0) as client:
        for i, t in enumerate(tests):
            res = execute(language, code, str(t.get("input") or ""), client=client)
            passed = res["ok"] and normalise(res["stdout"]) == normalise(t.get("expected"))
            hidden = bool(t.get("hidden"))
            row = {"index": i + 1, "hidden": hidden, "passed": passed, "phase": res["phase"], "timedOut": res["timedOut"],
                   "error": (res["stderr"] or None) if not res["ok"] else None}
            if not hidden or reveal_hidden:
                row.update({"input": t.get("input"), "expected": t.get("expected"), "actual": res["stdout"]})
            out.append(row)
    return out
