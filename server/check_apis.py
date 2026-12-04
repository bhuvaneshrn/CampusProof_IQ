import os
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))
load_dotenv(BASE_DIR / ".env")

from app.db import get_db_mode, init_db  # noqa: E402
from app.seed import seed_if_empty  # noqa: E402


def check():
    print("=== Checking Configured APIs & Neon DB (Python) ===")

    # 1. Neon PostgreSQL
    try:
        init_db()
        seed_if_empty()
        print(f"✓ Neon PostgreSQL: Connected & Seeded (mode: {get_db_mode()})")
    except Exception as err:
        print(f"✗ Neon PostgreSQL Failed: {err}")

    with httpx.Client(timeout=20.0) as client:
        # 2. Groq Resume API
        resume_key = (os.getenv("GROQ_RESUME_API_KEY") or "").strip()
        if not resume_key:
            print("✗ GROQ_RESUME_API_KEY: Not set in server/.env")
        else:
            try:
                r = client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {resume_key}"},
                    json={"model": os.getenv("GROQ_RESUME_MODEL") or "openai/gpt-oss-120b", "messages": [{"role": "user", "content": "Reply with OK"}], "max_tokens": 10},
                )
                j = r.json()
                if r.is_success:
                    print(f"✓ GROQ_RESUME_API_KEY: Working ({j.get('model') or 'ok'})")
                else:
                    print(f"✗ GROQ_RESUME_API_KEY Error {r.status_code}: {(j.get('error') or {}).get('message') or j}")
            except Exception as err:
                print(f"✗ GROQ_RESUME_API_KEY Failed: {err}")

        # 3. Groq Chat API
        chat_key = (os.getenv("GROQ_CHAT_API_KEY") or "").strip()
        if not chat_key:
            print("✗ GROQ_CHAT_API_KEY: Not set in server/.env")
        else:
            try:
                r = client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {chat_key}"},
                    json={"model": os.getenv("GROQ_CHAT_MODEL") or "openai/gpt-oss-20b", "messages": [{"role": "user", "content": "Reply with OK"}], "max_tokens": 10},
                )
                j = r.json()
                if r.is_success:
                    print(f"✓ GROQ_CHAT_API_KEY: Working ({j.get('model') or 'ok'})")
                else:
                    print(f"✗ GROQ_CHAT_API_KEY Error {r.status_code}: {(j.get('error') or {}).get('message') or j}")
            except Exception as err:
                print(f"✗ GROQ_CHAT_API_KEY Failed: {err}")

        # 4. Deepgram API
        dg_key = (os.getenv("DEEPGRAM_API_KEY") or "").strip()
        if not dg_key:
            print("✗ DEEPGRAM_API_KEY: Not set in server/.env")
        else:
            try:
                r = client.post(
                    "https://api.deepgram.com/v1/speak?model=aura-asteria-en",
                    headers={"Authorization": f"Token {dg_key}", "Content-Type": "application/json"},
                    json={"text": "CampusProof IQ voice check."},
                )
                if r.is_success:
                    print("✓ DEEPGRAM_API_KEY: Working (TTS Aura audio generated)")
                else:
                    print(f"✗ DEEPGRAM_API_KEY Error {r.status_code}: {r.text[:150]}")
            except Exception as err:
                print(f"✗ DEEPGRAM_API_KEY Failed: {err}")

        # 5. GitHub API
        gh_token = (os.getenv("GITHUB_TOKEN") or "").strip()
        try:
            headers = {"User-Agent": "CampusProof-IQ"}
            if gh_token:
                headers["Authorization"] = f"Bearer {gh_token}"
            r = client.get("https://api.github.com/rate_limit", headers=headers)
            j = r.json()
            if r.is_success:
                rate = j.get("rate") or {}
                print(f"✓ GitHub API: Working (Remaining: {rate.get('remaining')}/{rate.get('limit')}, Token set: {bool(gh_token)})")
            else:
                print(f"✗ GitHub API Error {r.status_code}: {j.get('message')}")
        except Exception as err:
            print(f"✗ GitHub API Failed: {err}")


if __name__ == "__main__":
    check()
