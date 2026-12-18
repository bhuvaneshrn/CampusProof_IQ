"""Install the language runtimes the coding tests need into a running Piston sandbox, then prove each one works.

Usage:  python scripts/install_code_runtimes.py [http://127.0.0.1:2000]
Defaults to CODE_RUNNER_URL, then http://127.0.0.1:2000. Safe to re-run: already installed runtimes are skipped.
Exits non-zero if any language still fails its test program.
"""
import json
import os
import sys
import urllib.error
import urllib.request

URL = (sys.argv[1] if len(sys.argv) > 1 else os.getenv("CODE_RUNNER_URL") or "http://127.0.0.1:2000").rstrip("/")
# language the portal uses -> (Piston package, test file, test program that prints 42)
CHECKS = {
    "python": ("python", "main.py", "print(6*7)"),
    "javascript": ("node", "main.js", "console.log(6*7)"),
    "java": ("java", "Main.java", "public class Main { public static void main(String[] a){ System.out.println(6*7); } }"),
    "c++": ("gcc", "main.cpp", "#include <iostream>\nint main(){ std::cout << 6*7 << std::endl; }"),
    "c": ("gcc", "main.c", "#include <stdio.h>\nint main(){ printf(\"%d\\n\", 6*7); return 0; }"),
}


def call(path, body=None, timeout=600):
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"{}")


def main() -> int:
    print(f"Sandbox: {URL}")
    try:
        available = call("/api/v2/packages", timeout=60)
    except Exception as exc:
        print(f"Cannot reach the sandbox: {exc}")
        return 2
    for pkg in sorted({v[0] for v in CHECKS.values()}):
        versions = [p for p in available if p["language"] == pkg]
        if not versions:
            print(f"  {pkg}: not offered by this Piston")
            continue
        if any(p.get("installed") for p in versions):
            print(f"  {pkg}: already installed")
            continue
        latest = sorted(versions, key=lambda p: [int(x) if x.isdigit() else 0 for x in p["language_version"].replace("-", ".").split(".")])[-1]
        print(f"  {pkg}: installing {latest['language_version']} (can take a few minutes)...")
        try:
            call("/api/v2/packages", {"language": pkg, "version": latest["language_version"]})
        except urllib.error.HTTPError as exc:
            print(f"    failed: {exc.read().decode()[:200]}")
    failed = 0
    print("Running a test program in each language:")
    for lang, (_, fname, code) in CHECKS.items():
        try:
            out = call("/api/v2/execute", {"language": lang, "version": "*", "files": [{"name": fname, "content": code}]}, timeout=60)
            ok = out.get("run", {}).get("stdout", "").strip() == "42"
        except Exception as exc:
            ok = False
            print(f"    {exc}")
        print(f"  {'OK  ' if ok else 'FAIL'} {lang}")
        failed += 0 if ok else 1
    print("All languages work." if not failed else f"{failed} language(s) failed.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
