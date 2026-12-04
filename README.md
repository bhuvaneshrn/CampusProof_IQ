# CampusProof IQ — Agentic Placement Intelligence Platform

Multi-tenant, evidence-verified EdTech & Campus Placement Intelligence platform built with **React + TypeScript + Vite + Tailwind CSS**, **Node.js + Express**, **Neon PostgreSQL**, **Groq AI** (separate Resume & Chat keys), **Deepgram Voice AI** (STT/TTS), and **GitHub REST API**.

---

## Quick Start Commands

### 1. Install Dependencies (first time only)
```bash
npm run install:all
```

### 2. Configure Environment (`server/.env`)
Copy `server/.env.example` to `server/.env` and set your keys:
- `DATABASE_URL` — Neon PostgreSQL connection string (leave blank to use built-in in-memory PostgreSQL `pg-mem`)
- `GROQ_RESUME_API_KEY` & `GROQ_RESUME_MODEL=openai/gpt-oss-120b`
- `GROQ_CHAT_API_KEY` & `GROQ_CHAT_MODEL=openai/gpt-oss-20b`
- `DEEPGRAM_API_KEY` — Deepgram Voice Consultant STT/TTS
- `GITHUB_TOKEN` — Optional GitHub PAT for higher API rate limits

### 3. Verify APIs & Seed Neon PostgreSQL
```bash
node server/check-apis.mjs
```

### 4. Run Both Backend & Frontend (Development Mode)
Open **two terminals** from the project root (`c:\Users\shyam\OneDrive\Desktop\edtech`):

**Terminal 1 — Start Backend API (`http://localhost:5000`):**
```bash
npm run dev:server
```

**Terminal 2 — Start Frontend Dev Server (`http://localhost:5173`):**
```bash
npm run dev:client
```

Then open **`http://localhost:5173`** in your browser.

---

### 5. Run Single-Port Production Mode (Optional)
Build the React frontend and serve everything from Express on `http://localhost:5000`:
```bash
npm run build
npm start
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
