# CampusProof IQ — Agentic Placement Intelligence Platform

Multi-tenant, evidence-verified EdTech & Campus Placement Intelligence platform built with **React + TypeScript + Vite + Tailwind CSS**, **Python (FastAPI + Uvicorn)**, **Neon PostgreSQL**, **Groq AI** (separate Resume & Chat keys), **Deepgram Voice AI** (STT/TTS), and **GitHub REST API**.

---

## Project at a glance

CampusProof IQ helps students prepare for campus placements and gives training and placement teams a way to review readiness. Students can build profiles, submit skills evidence, connect GitHub repositories, and practice mock interviews. Staff use role-specific dashboards to review evidence, manage mock drives, and track eligibility and readiness.

| Path | What it contains |
| --- | --- |
| `client/src/portals/` | React and TypeScript dashboards for students, placement officers, administrators, mentors, and recruiters |
| `server/app/routes/` | FastAPI routes for accounts, student activity, role-specific workflows, and files |
| `server/app/services/` | GitHub evidence inspection, AI-assisted resume and interview features, and audit records |
| `server/app/schema.sql` | PostgreSQL schema for institutions, profiles, evidence, and placement workflows |
| `server/test/` | Backend tests for routes, tenancy, audit behavior, and performance |

## Quick Start Commands

### 1. Install Dependencies (first time only)
```bash
pip install -r server/requirements.txt
npm run install:client
```

### 2. Configure Environment (`server/.env`)
Copy `server/.env.example` to `server/.env` and set your keys:
- `DATABASE_URL` — Neon PostgreSQL connection string (leave blank to use built-in SQLite fallback)
- `GROQ_RESUME_API_KEY` & `GROQ_RESUME_MODEL=openai/gpt-oss-120b`
- `GROQ_CHAT_API_KEY` & `GROQ_CHAT_MODEL=openai/gpt-oss-20b`
- `DEEPGRAM_API_KEY` — Deepgram Voice Consultant STT/TTS
- `GITHUB_TOKEN` — Optional GitHub PAT for higher API rate limits

### 3. Verify APIs & Seed Neon PostgreSQL
```bash
python server/check_apis.py
```

### 4. Run Both Backend (Python) & Frontend (Development Mode)
Open **two terminals** from the project root (`c:\Users\shyam\OneDrive\Desktop\edtech`):

**Terminal 1 — Start Python FastAPI Backend (`http://localhost:5000`):**
```bash
python -m uvicorn app.main:app --app-dir server --host 0.0.0.0 --port 5000 --reload
```
*(or `npm run dev:server`)*

**Terminal 2 — Start Frontend Dev Server (`http://localhost:5173`):**
```bash
npm run dev:client
```

Then open **`http://localhost:5173`** in your browser.

---

### 5. Run Single-Port Production Mode (Optional)
Build the React frontend and serve everything directly from Python FastAPI on `http://localhost:5000`:
```bash
npm run build
python -m uvicorn app.main:app --app-dir server --host 0.0.0.0 --port 5000
```

---

## Demo Login Credentials (Privileged MFA OTP: `123456`)

| Role | Email | Password | MFA |
| :--- | :--- | :--- | :--- |
| **Main Admin (Platform)** | `mainadmin@campusproof.edu` | `Admin@123` | `123456` |
| **University Admin (MTU)** | `univadmin@mtu.edu` | `Univ@123` | `123456` |
| **College Admin (VPPCOE)** | `collegeadmin@vppcoe.edu` | `College@123` | `123456` |
| **College Admin (SPIT)** | `collegeadmin@spit.edu` | `College@123` | `123456` |
| **T&P Officer (VPPCOE)** | `tnp@vppcoe.edu` | `Tnp@123` | `123456` |
| **T&P Officer (SPIT)** | `tnp@spit.edu` | `Tnp@123` | `123456` |
| **Department Coordinator** | `dept@vppcoe.edu` | `Dept@123` | None |
| **Mentor / Assessor** | `mentor@vppcoe.edu` | `Mentor@123` | None |
| **Recruiter** | `recruiter@techcorp.io` | `Recruiter@123` | None |
| **Student (VPPCOE - Rahul)** | `rahul.sharma@vppcoe.edu` | `Student@123` | Self-Register Supported |
| **Student (SPIT - Aditya)** | `aditya.joshi@spit.edu` | `Student@123` | Self-Register Supported |

See `CampusProof_IQ_Documentation_and_Credentials.pdf` for full architecture, database schema, and role/page documentation.
