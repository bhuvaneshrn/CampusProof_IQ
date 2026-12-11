import json
import os
import bcrypt

from .db import init_db, query, query_all, query_one
from .services.audit import log_audit


def _hash_pw(pw: str) -> str:
    return bcrypt.hashpw(pw.encode("utf-8"), bcrypt.gensalt(rounds=8)).decode("utf-8")


def seed_if_empty() -> dict:
    init_db()
    existing = query_one("SELECT COUNT(*) AS cnt FROM universities")
    if int((existing or {}).get("cnt") or 0) > 0:
        return {"seeded": False}

    demo_password = os.getenv("DEMO_ACCOUNT_PASSWORD", "").strip()
    if len(demo_password) < 16:
        raise RuntimeError("Set DEMO_ACCOUNT_PASSWORD to a unique value of at least 16 characters before seeding demo data.")

    print("[Seed] Populating CampusProof IQ with 2 colleges, 8 roles, and rich placement data...")

    univ_row = query_one(
        "INSERT INTO universities (name, code, location, policies_json) VALUES ($1,$2,$3,$4) RETURNING id",
        [
            "Example Technical University",
            "ETU",
            "Example City",
            json.dumps(
                {
                    "defaultTaxonomy": "ESCO + O*NET + NSQF v2.4",
                    "skillExpiryDays": 365,
                    "dpdpRetentionDays": 1095,
                    "fairnessThresholdRatio": 0.8,
                }
            ),
        ],
    )
    university_id = univ_row["id"]

    vppcoe_id = query_one(
        "INSERT INTO colleges (university_id, name, code, city, tier, branding_json, policies_json, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [
            university_id,
            "Example College A",
            "EXAMPLE-A",
            "Example City",
            "Tier-1",
            json.dumps({"primaryColor": "#F05A28", "motto": "Evidence-Verified Excellence"}),
            json.dumps({"requireMentorForPrivateRepos": True, "allowNonRepoProofs": True, "retentionDays": 1095}),
            "active",
        ],
    )["id"]

    spit_id = query_one(
        "INSERT INTO colleges (university_id, name, code, city, tier, branding_json, policies_json, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [
            university_id,
            "Example College B",
            "EXAMPLE-B",
            "Example City",
            "Tier-1",
            json.dumps({"primaryColor": "#1F7A4D", "motto": "Skill Graph & Career Outcomes"}),
            json.dumps({"requireMentorForPrivateRepos": True, "allowNonRepoProofs": True, "retentionDays": 1095}),
            "active",
        ],
    )["id"]

    for name, code, hod in [
        ("Computer Science & Engineering", "CSE", "Department Head A"),
        ("Information Technology", "IT", "Department Head B"),
        ("AI & Data Science", "AIDS", "Department Head C"),
        ("Electronics & Telecom", "EXTC", "Department Head D"),
    ]:
        query("INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)", [vppcoe_id, name, code, hod])

    for name, code, hod in [
        ("Computer Engineering", "CSE", "Department Head E"),
        ("Information Technology", "IT", "Department Head F"),
        ("Electronics & Computer", "ECE", "Department Head G"),
    ]:
        query("INSERT INTO departments (college_id, name, code, hod_name) VALUES ($1,$2,$3,$4)", [spit_id, name, code, hod])

    def create_user(college_id=None, department=None, role="student", name="", email="", password="", mfa=False):
        r = query_one(
            """INSERT INTO users (college_id, university_id, department, role, name, email, password_hash, status, mfa_enabled)
               VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8) RETURNING id""",
            [college_id, university_id, department, role, name, email, _hash_pw(password), mfa],
        )
        return r["id"]

    create_user(None, None, "main_admin", "Demo Main Administrator", "main-admin@example.test", demo_password, True)
    create_user(None, None, "university_admin", "Demo University Administrator", "university-admin@example.test", demo_password, True)
    vpp_college_admin_id = create_user(vppcoe_id, None, "college_admin", "Demo College Administrator A", "college-admin-a@example.test", demo_password, True)
    create_user(spit_id, None, "college_admin", "Demo College Administrator B", "college-admin-b@example.test", demo_password, True)
    vpp_tnp_id = create_user(vppcoe_id, "T&P Cell", "tnp_officer", "Demo Placement Officer A", "placement-officer-a@example.test", demo_password, True)
    create_user(spit_id, "T&P Cell", "tnp_officer", "Demo Placement Officer B", "placement-officer-b@example.test", demo_password, True)
    cse_coord_id = create_user(vppcoe_id, "CSE", "dept_coordinator", "Demo Department Coordinator", "coordinator@example.test", demo_password, False)
    it_coord_id = create_user(vppcoe_id, "IT", "dept_coordinator", "Demo IT Department Coordinator", "coordinator-it@example.test", demo_password, False)
    b_coord_id = create_user(spit_id, "CSE", "dept_coordinator", "Demo Department Coordinator B", "coordinator-b@example.test", demo_password, False)
    for cid_, code_, uid_ in ((vppcoe_id, "CSE", cse_coord_id), (vppcoe_id, "IT", it_coord_id), (spit_id, "CSE", b_coord_id)):
        query("UPDATE departments SET coordinator_user_id = $1 WHERE college_id = $2 AND code = $3", [uid_, cid_, code_])
    # Academic years and the department batches the College Admin manages (students are associated by graduation year).
    ay_ids = {}
    for label, sy in (("2025-26", 2025), ("2026-27", 2026)):
        ay_ids[label] = query_one("INSERT INTO academic_years (college_id, label, start_year, end_year, status) VALUES ($1,$2,$3,$4,'active') RETURNING id",
                                  [vppcoe_id, label, sy, sy + 1])["id"]
    for d in query_all("SELECT id, code FROM departments WHERE college_id = $1", [vppcoe_id]):
        for grad in (2026, 2027):
            query("""INSERT INTO academic_batches (college_id, department_id, department_code, academic_year_id, batch_name, admission_year, graduation_year, status)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,'active')""",
                  [vppcoe_id, d["id"], d["code"], ay_ids["2025-26"] if grad == 2026 else ay_ids["2026-27"], f"{d['code']} {grad}", grad - 4, grad])
    vpp_mentor_id = create_user(vppcoe_id, "CSE", "mentor", "Demo Mentor", "mentor@example.test", demo_password, False)
    vpp_recruiter_id = create_user(vppcoe_id, "Talent Acquisition", "recruiter", "Demo Recruiter", "recruiter@example.test", demo_password, False)

    vpp_students = [
        ("Demo Student 01", "student01@example.test", "DEMO-CSE-01", "CSE", 8.6, 0, "expressjs", "https://github.com/expressjs/express", 215, "interviewing", "", 0, 84, "Unspecified", "Unspecified", ["Backend Developer", "Full Stack Engineer"], [("Node.js", "Verified", "GitHub Repo + Assessment", 92, "ESCO-ICT-2512", False), ("TypeScript", "Verified", "GitHub Repo", 88, "ESCO-ICT-2514", False), ("Python", "Verified", "GitHub + Certificate", 85, "ESCO-ICT-2511", False), ("SQL", "Expired", "Lab Assessment (14 mo ago)", 62, "ESCO-ICT-2521", True), ("Docker", "Claimed", "Self-declared", 40, "ESCO-ICT-2519", False), ("React", "Evidence-linked", "Portfolio Project", 78, "ESCO-ICT-2513", False)]),
        ("Demo Student 02", "student02@example.test", "DEMO-CSE-02", "CSE", 9.1, 0, "pallets", "https://github.com/pallets/flask", 310, "placed", "CloudScale Systems", 14.5, 93, "Unspecified", "Unspecified", ["Cloud Backend Engineer", "ML Engineer"], [("Python", "Verified", "GitHub Repo + Viva", 95, "ESCO-ICT-2511", False), ("SQL", "Verified", "Machine Test 19/20", 91, "ESCO-ICT-2521", False), ("Docker", "Verified", "DevOps Lab + GitHub", 89, "ESCO-ICT-2519", False), ("Kubernetes", "Evidence-linked", "Cloud Certification", 80, "ESCO-ICT-2520", False)]),
        ("Demo Student 03", "student03@example.test", "DEMO-IT-03", "IT", 8.2, 0, "axios", "https://github.com/axios/axios", 180, "placed", "FinTech Labs", 11.2, 86, "Unspecified", "Unspecified", ["Full Stack Engineer"], [("JavaScript", "Verified", "GitHub Repo", 90, "ESCO-ICT-2513", False), ("React", "Verified", "Capstone Project", 87, "ESCO-ICT-2513", False), ("PostgreSQL", "Verified", "Mentor Attestation", 82, "ESCO-ICT-2521", False)]),
        ("Demo Student 04", "student04@example.test", "DEMO-AI-04", "AIDS", 8.9, 0, "scikit-learn", "https://github.com/fastapi/fastapi", 195, "placed", "DataPulse AI", 13.0, 89, "Unspecified", "Unspecified", ["AI / ML Engineer", "Data Engineer"], [("Python", "Verified", "GitHub + Competition", 94, "ESCO-ICT-2511", False), ("Machine Learning", "Verified", "Hackathon Winner", 88, "ESCO-ICT-2518", False), ("SQL", "Verified", "Assessment", 85, "ESCO-ICT-2521", False)]),
        ("Demo Student 05", "student05@example.test", "DEMO-CSE-05", "CSE", 7.1, 1, "demo-student-05", "https://github.com/expressjs/express", 64, "unplaced", "", 0, 54, "Unspecified", "Unspecified", ["Backend Developer"], [("Java", "Evidence-linked", "Lab Assignment", 68, "ESCO-ICT-2512", False), ("SQL", "Claimed", "Self-declared", 42, "ESCO-ICT-2521", False), ("Spring Boot", "Expired", "Old Coursework", 50, "ESCO-ICT-2512", True)]),
        ("Demo Student 06", "student06@example.test", "DEMO-IT-06", "IT", 8.4, 0, "demo-student-06", "https://github.com/vitejs/vite", 142, "interviewing", "", 0, 79, "Unspecified", "Unspecified", ["Frontend Developer", "Full Stack Engineer"], [("React", "Verified", "GitHub Repo", 89, "ESCO-ICT-2513", False), ("TypeScript", "Verified", "Mentor Viva", 84, "ESCO-ICT-2514", False), ("SQL", "Observed", "Mock Test", 68, "ESCO-ICT-2521", False)]),
        ("Demo Student 07", "student07@example.test", "DEMO-ET-07", "EXTC", 7.4, 0, "demo-student-07", "https://github.com/pallets/flask", 88, "unplaced", "", 0, 61, "Unspecified", "Unspecified", ["Embedded Systems", "Backend Developer"], [("C++", "Verified", "Embedded Lab", 82, "ESCO-ICT-2511", False), ("Python", "Evidence-linked", "IoT Project", 74, "ESCO-ICT-2511", False), ("Docker", "Claimed", "Self-declared", 35, "ESCO-ICT-2519", False)]),
        ("Demo Student 08", "student08@example.test", "DEMO-AI-08", "AIDS", 8.7, 0, "demo-student-08", "https://github.com/fastapi/fastapi", 165, "placed", "QuantAnalytics", 10.5, 87, "Unspecified", "Unspecified", ["Data Analyst", "ML Engineer"], [("Python", "Verified", "GitHub + Certificate", 90, "ESCO-ICT-2511", False), ("SQL", "Verified", "Mock Drive 18/20", 88, "ESCO-ICT-2521", False), ("PowerBI", "Verified", "Capstone Report", 85, "ESCO-ICT-2522", False)]),
        ("Demo Student 09", "student09@example.test", "DEMO-CSE-09", "CSE", 7.8, 0, "demo-student-09", "https://github.com/axios/axios", 112, "unplaced", "", 0, 67, "Unspecified", "Unspecified", ["Backend Developer"], [("Node.js", "Evidence-linked", "GitHub Repo", 76, "ESCO-ICT-2512", False), ("MongoDB", "Verified", "Project Viva", 80, "ESCO-ICT-2521", False), ("Docker", "Claimed", "Self-declared", 40, "ESCO-ICT-2519", False)]),
        ("Demo Student 10", "student10@example.test", "DEMO-IT-10", "IT", 8.5, 0, "demo-student-10", "https://github.com/expressjs/express", 190, "placed", "TechCorp Global", 12.0, 88, "Unspecified", "Unspecified", ["Full Stack Engineer"], [("React", "Verified", "GitHub Repo", 91, "ESCO-ICT-2513", False), ("Node.js", "Verified", "Assessment", 87, "ESCO-ICT-2512", False), ("SQL", "Verified", "Mock Drive", 84, "ESCO-ICT-2521", False)]),
    ]
    spit_students = [
        ("Demo Student 11", "student11@example.test", "DEMO-CSE-11", "CSE", 9.3, 0, "demo-student-11", "https://github.com/vitejs/vite", 340, "placed", "CloudScale Systems", 18.0, 95, "Unspecified", "Unspecified", ["SDE-1", "Distributed Systems"], [("Go", "Verified", "GitHub + Assessment", 94, "ESCO-ICT-2511", False), ("Docker", "Verified", "Open Source PR", 92, "ESCO-ICT-2519", False), ("SQL", "Verified", "Mock Drive", 90, "ESCO-ICT-2521", False)]),
        ("Demo Student 12", "student12@example.test", "DEMO-IT-12", "IT", 8.8, 0, "demo-student-12", "https://github.com/fastapi/fastapi", 250, "placed", "FinTech Labs", 15.0, 90, "Unspecified", "Unspecified", ["Backend Developer"], [("Python", "Verified", "GitHub Repo", 91, "ESCO-ICT-2511", False), ("PostgreSQL", "Verified", "Assessment", 88, "ESCO-ICT-2521", False)]),
        ("Demo Student 13", "student13@example.test", "DEMO-CSE-13", "CSE", 8.6, 0, "demo-student-13", "https://github.com/expressjs/express", 220, "placed", "TechCorp Global", 14.0, 88, "Unspecified", "Unspecified", ["Full Stack Engineer"], [("TypeScript", "Verified", "GitHub", 89, "ESCO-ICT-2514", False), ("React", "Verified", "Project Viva", 86, "ESCO-ICT-2513", False)]),
        ("Demo Student 14", "student14@example.test", "DEMO-EC-14", "ECE", 8.1, 0, "demo-student-14", "https://github.com/pallets/flask", 145, "placed", "EdgeSilicon", 11.5, 83, "Unspecified", "Unspecified", ["Embedded AI Engineer"], [("C++", "Verified", "Lab + GitHub", 87, "ESCO-ICT-2511", False), ("Python", "Verified", "Certificate", 82, "ESCO-ICT-2511", False)]),
        ("Demo Student 15", "student15@example.test", "DEMO-IT-15", "IT", 7.5, 0, "demo-student-15", "https://github.com/axios/axios", 95, "unplaced", "", 0, 65, "Unspecified", "Unspecified", ["Backend Developer"], [("Node.js", "Evidence-linked", "Project", 72, "ESCO-ICT-2512", False), ("SQL", "Claimed", "Self-declared", 45, "ESCO-ICT-2521", False)]),
        ("Demo Student 16", "student16@example.test", "DEMO-CSE-16", "CSE", 8.9, 0, "demo-student-16", "https://github.com/fastapi/fastapi", 270, "placed", "DataPulse AI", 16.0, 91, "Unspecified", "Unspecified", ["AI Engineer"], [("Python", "Verified", "GitHub + Viva", 93, "ESCO-ICT-2511", False), ("Docker", "Verified", "Lab", 85, "ESCO-ICT-2519", False)]),
        ("Demo Student 17", "student17@example.test", "DEMO-EC-17", "ECE", 7.2, 1, "demo-student-17", "https://github.com/pallets/flask", 75, "unplaced", "", 0, 58, "Unspecified", "Unspecified", ["Software Engineer"], [("Python", "Observed", "Lab", 64, "ESCO-ICT-2511", False), ("SQL", "Expired", "Old Course", 48, "ESCO-ICT-2521", True)]),
        ("Demo Student 18", "student18@example.test", "DEMO-IT-18", "IT", 8.4, 0, "demo-student-18", "https://github.com/vitejs/vite", 175, "placed", "TechCorp Global", 12.5, 86, "Unspecified", "Unspecified", ["Frontend Engineer"], [("React", "Verified", "GitHub Repo", 90, "ESCO-ICT-2513", False), ("TypeScript", "Verified", "Assessment", 85, "ESCO-ICT-2514", False)]),
    ]

    inserted = {}
    for cid, s_list in [(vppcoe_id, vpp_students), (spit_id, spit_students)]:
        for s in s_list:
            name, email, roll, branch, cgpa, backlogs, gh, repo_url, lc, status, company, pkg, readiness, gender, cat, roles, skills = s
            uid = create_user(cid, branch, "student", name, email, demo_password, False)
            sp = query_one(
                """INSERT INTO student_profiles
                   (user_id, college_id, roll_no, branch, batch_year, cgpa, backlogs, target_roles_json,
                    github_username, github_project_url, github_connected, leetcode_username, leetcode_solved,
                    placement_status, placed_company, placed_package_lpa, readiness_score, profile_completeness,
                    gender, category, resume_text, consent_json)
                   VALUES ($1,$2,$3,$4,'2026',$5,$6,$7,$8,$9,TRUE,$10,$11,$12,$13,$14,$15,88,$16,$17,$18,$19)
                   RETURNING id""",
                [uid, cid, roll, branch, cgpa, backlogs, json.dumps(roles), gh, repo_url, gh, lc, status, company, pkg, readiness, gender, cat, f"{name} — {branch} Undergraduate (CGPA {cgpa}). Target: {', '.join(roles)}. GitHub: {repo_url}. LeetCode Solved: {lc}.",
                 json.dumps({"githubReadOnly": True, "recruiterVisible": True, "aiProfiling": True, "dpdpAccepted": True, "noticeVersion": "demo-seed"})],
            )
            sid = sp["id"]
            inserted[email] = {"studentId": sid, "userId": uid}

            for sk_name, st_state, src, conf, tax, is_exp in skills:
                expl = (
                    f"Verified with {conf}% confidence via {src}." if st_state == "Verified"
                    else "Proof is older than 12 months and needs fresh verification." if st_state == "Expired"
                    else "Self-declared by student; awaiting code or assessment proof." if st_state == "Claimed"
                    else "Linked to submitted project/assessment evidence."
                )
                query(
                    """INSERT INTO skills
                       (student_id, college_id, name, taxonomy_code, state, source, confidence, evidence_summary, explanation, verified_by, verified_at, expires_at)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
                    [sid, cid, sk_name, tax, st_state, src, conf, f"Linked to {src} ({repo_url})", expl, "T&P Verification Engine" if st_state == "Verified" else None, "2026-09-15" if st_state == "Verified" else None, "2025-10-01" if is_exp else "2027-09-15"],
                )

            query(
                """INSERT INTO evidence_items
                   (student_id, college_id, type, title, source_url, linked_skills_json, status, ai_suggestion, verified_by, security_scan_status)
                   VALUES ($1,$2,'github_repo',$3,$4,$5,$6,$7,$8,'Passed (0 secrets leaked)')""",
                [sid, cid, f"{name.split(' ')[0]}'s Production Repository", repo_url, json.dumps([x[0] for x in skills[:3]]), "Verified" if readiness > 70 else "Pending", f"AI Profiler recommends VERIFY (Confidence {readiness}%): Consistent commits on main branch.", "Demo Placement Officer A" if readiness > 70 else None],
            )
            query(
                """INSERT INTO evidence_items
                   (student_id, college_id, type, title, source_url, qr_code_ref, linked_skills_json, status, ai_suggestion)
                   VALUES ($1,$2,'certificate',$3,$4,$5,$6,'Pending','QR issuer signature valid; awaiting T&P officer confirmation.')""",
                [sid, cid, f"{roles[0]} Specialization Certificate", "https://credentials.example.test/verify/cert-2026", f"QR-ETU-{sid}-2026", json.dumps([skills[0][0]])],
            )

    rahul = inserted.get("student01@example.test")
    rohan = inserted.get("student05@example.test")
    ishita = inserted.get("student06@example.test")

    if rahul:
        for sk, title, desc, tt, due, st in [
            ("SQL", "Window Functions & Query Optimization Set (15 Queries)", "Complete 15 advanced SQL joins, CTEs, and indexing exercises.", "practice", "2026-12-18", "pending"),
            ("SQL", "Build Normalized E-Commerce Ledger Mini-Project", "Design a 3NF PostgreSQL schema with transaction locks and push to GitHub.", "mini_project", "2026-12-22", "pending"),
            ("Docker", "Containerize Node.js + Postgres API with Multi-Stage Dockerfile", "Publish Dockerfile & compose YAML to earn Verified Docker competency.", "mini_project", "2026-12-28", "submitted"),
        ]:
            query(
                "INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status, submission_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
                [rahul["studentId"], vppcoe_id, sk, title, desc, tt, due, st, "https://github.com/expressjs/express" if st == "submitted" else None],
            )

    apt = [
        {"q": "If a SQL query joins two tables of 10k rows without an index, what is the worst-case scan complexity?", "options": ["O(1)", "O(log N)", "O(N * M)", "O(N + M)"], "ans": 2, "topic": "SQL"},
        {"q": "Which HTTP status code indicates a request conflicts with the current state of the server?", "options": ["400", "403", "409", "422"], "ans": 2, "topic": "Backend APIs"},
        {"q": "In a B+ Tree index, where are actual data record pointers stored?", "options": ["Root node only", "Internal nodes", "Leaf nodes only", "Hash buckets"], "ans": 2, "topic": "SQL"},
        {"q": "What is the time complexity of finding shortest path in an unweighted graph using BFS?", "options": ["O(V + E)", "O(V^2)", "O(E log V)", "O(V log V)"], "ans": 0, "topic": "DSA"},
        {"q": "Which isolation level prevents dirty reads and non-repeatable reads in PostgreSQL?", "options": ["Read Uncommitted", "Read Committed", "Repeatable Read", "None"], "ans": 2, "topic": "SQL"},
    ]
    mach = [
        {"id": 1, "title": "Top 2 Salaries Per Department (SQL)", "marks": 10, "prompt": "Write a PostgreSQL query using DENSE_RANK() to return the top 2 highest-paid employees per department.", "starter": "SELECT dept_id, emp_name, salary FROM (\n  -- your window function here\n) t WHERE rnk <= 2;"},
        {"id": 2, "title": "Rate Limiter Sliding Window", "marks": 10, "prompt": "Implement allowRequest(userId, timestampSec) permitting max 5 requests per 60 seconds.", "starter": "def allow_request(user_id, ts):\n    return True"},
    ]
    inter = [
        "Explain how connection pooling improves PostgreSQL throughput under high concurrency.",
        "Walk through a bug you solved in your GitHub project and how you verified the fix.",
        "How would you design an auditable eligibility engine without black-box scoring?",
    ]

    md1_id = query_one(
        "INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, machine_questions_json, interview_questions_json, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [vppcoe_id, "Backend Developer Readiness Mock Drive #4", "Backend Developer", json.dumps(apt), json.dumps(mach), json.dumps(inter), vpp_tnp_id],
    )["id"]
    query(
        "INSERT INTO mock_drives (college_id, title, target_role, aptitude_questions_json, machine_questions_json, interview_questions_json, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [vppcoe_id, "Full Stack & Cloud Mock Drive #2", "Full Stack Engineer", json.dumps(apt), json.dumps(mach), json.dumps(inter), vpp_tnp_id],
    )

    if rahul:
        query(
            """INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total, interview_score, interview_total, status, weak_topics_json, reason_codes_json, feedback)
               VALUES ($1,$2,$3,'Backend Developer',21,30,12,20,14,20,'Completed',$4,$5,$6)""",
            [md1_id, rahul["studentId"], vppcoe_id, json.dumps(["SQL Joins & Indexing", "Problem Solving Edge Cases"]), json.dumps(["APT-SQL-04: Missed B+ Tree & Isolation Qs"]), "Strong API fundamentals; weak in SQL indexing."],
        )

    pol1_id = query_one(
        "INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by) VALUES ($1,$2,'v2.1',7.5,0,$3,2,40,$4) RETURNING id",
        [vppcoe_id, "Tier-1 Product Engineering Policy", json.dumps(["CSE", "IT", "AIDS"]), vpp_tnp_id],
    )["id"]
    pol2_id = query_one(
        "INSERT INTO eligibility_policies (college_id, name, version, min_cgpa, max_backlogs, allowed_branches_json, min_verified_skills, min_mock_score, created_by) VALUES ($1,$2,'v1.4',6.8,1,$3,1,30,$4) RETURNING id",
        [vppcoe_id, "Core & Associate Developer Policy", json.dumps(["CSE", "IT", "AIDS", "EXTC"]), vpp_tnp_id],
    )["id"]

    d1_id = query_one(
        "INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version) VALUES ($1,$2,'TechCorp Global','Backend Developer','2026-12-12','Auditorium A (Slot 10:00 AM)',12.5,'Mumbai / Hybrid','approved',$3,$4,$5,'JD-TC-v2.0') RETURNING id",
        [vppcoe_id, vpp_recruiter_id, json.dumps(["Node.js", "SQL"]), json.dumps(["TypeScript", "Docker"]), pol1_id],
    )["id"]
    d2_id = query_one(
        "INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version) VALUES ($1,$2,'CloudScale Systems','Cloud Platform Associate','2026-12-16','Seminar Hall 2 (Slot 2:00 PM)',14.5,'Bengaluru','approved',$3,$4,$5,'JD-CS-v1.2') RETURNING id",
        [vppcoe_id, vpp_recruiter_id, json.dumps(["Python", "Docker"]), json.dumps(["Kubernetes", "SQL"]), pol1_id],
    )["id"]
    d3_id = query_one(
        "INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, eligibility_policy_id, jd_version) VALUES ($1,$2,'FinTech Labs','Junior Full Stack Engineer','2026-12-08','Lab 304 (Completed / Recent Interview)',11.0,'Mumbai','approved',$3,$4,$5,'JD-FT-v1.0') RETURNING id",
        [vppcoe_id, vpp_recruiter_id, json.dumps(["React", "Node.js"]), json.dumps(["SQL"]), pol2_id],
    )["id"]
    query(
        "INSERT INTO drives (college_id, recruiter_id, company_name, role_title, drive_date, room, package_lpa, location, status, must_have_skills_json, preferred_skills_json, jd_version) VALUES ($1,$2,'CloudScale Systems','SDE-1 Distributed Systems','2026-12-14','Example College B Main Hall',18.0,'Bengaluru','approved',$3,$4,'JD-EXAMPLE-B-v1.0')",
        [spit_id, vpp_recruiter_id, json.dumps(["Go", "Docker", "SQL"]), json.dumps(["Kubernetes"])],
    )

    if rahul:
        query(
            "INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback) VALUES ($1,$2,$3,TRUE,$4,'v2.1','Interviewing','2026-12-12 10:30 AM — Panel 2','Strong Node.js architecture; SQL indexing round scheduled.')",
            [d1_id, rahul["studentId"], vppcoe_id, json.dumps([{"rule": "CGPA >= 7.5", "actual": "8.6", "passed": True}])],
        )
        query(
            "INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_feedback) VALUES ($1,$2,$3,FALSE,$4,'v2.1','Registered','Blocked on Expired SQL & Unverified Docker proof')",
            [d2_id, rahul["studentId"], vppcoe_id, json.dumps([{"rule": "Must-Have: Docker (Verified)", "actual": "Claimed", "passed": False}])],
        )
        query(
            "INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback) VALUES ($1,$2,$3,TRUE,$4,'v1.4','Shortlisted','2026-12-08 02:15 PM — Panel 1','Cleared Technical Round 1.')",
            [d3_id, rahul["studentId"], vppcoe_id, json.dumps([{"rule": "CGPA >= 6.8", "actual": "8.6", "passed": True}])],
        )
        query(
            "INSERT INTO appeals (student_id, college_id, drive_id, decision_ref, reason, supporting_evidence_url, status, deadline) VALUES ($1,$2,$3,'ELIG-CS-2026-09','Submitted Docker repo; requesting re-evaluation.','https://github.com/expressjs/express','open','2026-12-14')",
            [rahul["studentId"], vppcoe_id, d2_id],
        )
        query(
            "INSERT INTO ai_approvals (college_id, student_id, suggestion_type, title, ai_suggestion, evidence_summary, confidence, impact_summary, status) VALUES ($1,$2,'skill_verification','Verify Docker Competency via Multi-Stage Repo','Approve Docker as Verified','Student submitted Dockerfile in Learning Path.',86,'Unlocks CloudScale Systems (14.5 LPA)','pending')",
            [vppcoe_id, rahul["studentId"]],
        )
        query(
            "INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at, skill_name, description, practical_status) VALUES ($1,$2,$3,'attestation','Attest Backend Express API Contribution','https://github.com/expressjs/express','pending','2026-12-10 04:00 PM','Express.js','I built and maintain the routing and middleware layer of our Express API: request validation, error handling and pagination. The linked repository shows my commits on main.','none')",
            [rahul["studentId"], vpp_mentor_id, vppcoe_id],
        )
        query(
            "INSERT INTO recruiter_shortlists (recruiter_id, student_id, college_id, drive_id, match_reasons_json, status, notes) VALUES ($1,$2,$3,$4,$5,'shortlisted','Matched Node.js + TypeScript')",
            [vpp_recruiter_id, rahul["studentId"], vppcoe_id, d1_id, json.dumps(["Node.js Verified (92%)", "TypeScript Verified (88%)"])],
        )
        query(
            "INSERT INTO notifications (user_id, college_id, title, message, category) VALUES ($1,$2,'SQL Proof Expired','Your SQL lab proof is over 12 months old.','warning')",
            [rahul["userId"], vppcoe_id],
        )

    if ishita:
        query(
            "INSERT INTO drive_applications (drive_id, student_id, college_id, eligible, rule_results_json, policy_version, stage, interview_slot, interview_feedback) VALUES ($1,$2,$3,TRUE,$4,'v1.4','Interviewing','2026-12-08 03:00 PM — Panel 1','Excellent React & TypeScript live coding.')",
            [d3_id, ishita["studentId"], vppcoe_id, json.dumps([{"rule": "CGPA >= 6.8", "actual": "8.4", "passed": True}])],
        )
    if rohan:
        query(
            "INSERT INTO ai_approvals (college_id, student_id, suggestion_type, title, ai_suggestion, evidence_summary, confidence, impact_summary, status) VALUES ($1,$2,'support_flag','Flag Demo Student 05 for Pre-Placement Mentor Support','Assign Mentor + SQL Workshop','Readiness 54%, 1 backlog.',81,'Advisory support nudge','pending')",
            [vppcoe_id, rohan["studentId"]],
        )

    query(
        "INSERT INTO bulk_mails (college_id, sender_id, template_name, subject, body, segment, recipient_count, status, sandbox_mode) VALUES ($1,$2,'Recruiter Drive Invitation 2026','Invitation: Example College A Hiring Season 2026-27','Explore verified skill graphs for Class of 2026.','Approved Recruiters (18 companies)',18,'sent',TRUE)",
        [vppcoe_id, vpp_tnp_id],
    )
    query(
        "INSERT INTO support_tickets (college_id, user_id, subject, category, priority, status, metadata_json) VALUES ($1,$2,'Configure GitHub App Webhook','Integrations','Medium','open',$3)",
        [vppcoe_id, vpp_college_admin_id, json.dumps({"tenantCode": "EXAMPLE-A"})],
    )
    log_audit("ELIGIBILITY_POLICY_PUBLISHED", college_id=vppcoe_id, university_id=university_id, actor_id=vpp_tnp_id, actor_name="Demo Placement Officer A", actor_role="tnp_officer", target_type="eligibility_policy", target_id=str(pol1_id), policy_version="v2.1")

    _seed_mentor_workspace(vppcoe_id, vpp_mentor_id, vpp_tnp_id, md1_id, inserted)

    print("[Seed] CampusProof IQ database seeded successfully.")
    return {"seeded": True}


def _seed_mentor_workspace(college_id, mentor_user_id, tnp_user_id, mock_drive_id, inserted):
    """Demo Mentor: a mentors row linked to the account, four allocated students and some live mentorship work.
    Dates are relative to the seeding day so the dashboard always has upcoming, due and overdue items."""
    from datetime import date, datetime, timedelta, timezone

    today = date.today()
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def day(offset):
        return (today + timedelta(days=offset)).isoformat()

    def at(offset, hhmm):
        return f"{day(offset)}T{hhmm}"

    students = {key: inserted.get(f"{key}@example.test") for key in ("student01", "student05", "student06", "student07")}
    if not all(students.values()):
        return
    sid = {k: v["studentId"] for k, v in students.items()}
    names = {k: (query_one("SELECT name FROM users WHERE id = $1", [v["userId"]]) or {}).get("name") or k for k, v in students.items()}

    mentor_id = query_one(
        """INSERT INTO mentors (user_id, college_id, name, email, mentor_type, department, skills_json, programmes_json, max_capacity, bio, office_hours)
           VALUES ($1,$2,'Demo Mentor','mentor@example.test','College Mentor','CSE',$3,$4,12,$5,$6) RETURNING id""",
        [mentor_user_id, college_id, json.dumps(["Node.js", "SQL", "System Design", "Docker"]), json.dumps(["Placement Acceleration"]),
         "Backend engineering mentor for the CSE placement cohort.", "Tue & Thu, 3-5 PM, Lab 2 / Google Meet"],
    )["id"]
    def allocate(m_id, key, atype, focus, follow, status="active", by=tnp_user_id, recommended_by=None, event="Assigned"):
        hist = json.dumps([{"at": now_iso, "by": "Seed data", "role": "tnp_officer", "event": event, "note": ""}])
        query(
            """INSERT INTO mentor_allocations (college_id, mentor_id, student_id, skill_focus, programme, status, assigned_by, recommended_by, notes,
                   follow_up_date, allocation_type, started_at, approved_by, approved_at, history_json, updated_at)
               VALUES ($1,$2,$3,$4,'Placement Acceleration',$5,$6,$7,'Allocated by the T&P cell.',$8,$9,$10,$6,CASE WHEN $5 = 'active' THEN $10 END,$11,$10)""",
            [college_id, m_id, sid[key], focus, status, by, recommended_by, follow, atype, at(-30, "09:00") if status == "active" else now_iso, hist],
        )

    for key, atype, focus, follow in (("student01", "Skill", "SQL & Docker verification", day(3)), ("student05", "General", "Placement readiness recovery", day(-2)),
                                      ("student06", "General", "Frontend interview prep", day(7)), ("student07", "Skill", "Backend fundamentals", day(5))):
        allocate(mentor_id, key, atype, focus, follow)

    # Other mentor categories (profiles without a login yet): a student can have several mentors with different focuses.
    other = {}
    for name, mtype, dept, skills, cap in (("Demo Industry Mentor", "Industry Mentor", "CSE", ["Cloud", "System Design"], 8),
                                           ("Demo Training Mentor", "Training Mentor", "T&P Cell", ["Aptitude", "Communication"], 30),
                                           ("Demo External Assessor", "External Assessor", None, ["Competency Assessment"], 40)):
        other[mtype] = query_one(
            """INSERT INTO mentors (college_id, name, mentor_type, department, skills_json, programmes_json, max_capacity)
               VALUES ($1,$2,$3,$4,$5,'[]',$6) RETURNING id""", [college_id, name, mtype, dept, json.dumps(skills), cap])["id"]
    allocate(other["Industry Mentor"], "student01", "Project", "Express API capstone", day(10))
    allocate(other["Training Mentor"], "student05", "Programme", "Aptitude & communication bootcamp", day(4))
    coordinator = query_one("SELECT id FROM users WHERE email = 'coordinator@example.test'")
    allocate(other["Industry Mentor"], "student07", "Project", "IoT telemetry service", None, status="recommended", by=None,
             recommended_by=(coordinator or {}).get("id"), event="Recommended")

    # Mentorship tasks with resources, outcomes and a submission / review history (attempts are never overwritten).
    def task(key, skill, title, ttype, due, status, desc, outcomes, resources, group=None, attempts=(), priority="Medium", started=None):
        row = query_one(
            """INSERT INTO learning_tasks (student_id, college_id, skill_name, title, description, task_type, due_date, status,
                   assigned_by, mentor_id, priority, expected_outcomes, resources_json, assigned_at, started_at, attempt_count, group_key, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$14) RETURNING id""",
            [sid[key], college_id, skill, title, desc, ttype, due, status, mentor_user_id, mentor_id, priority, outcomes,
             json.dumps(resources), at(-8, "10:00"), started, len(attempts), group],
        )
        tid = row["id"]

        def event(name, frm, to, note, when, actor="Demo Mentor", role="mentor", sub_id=None):
            query("""INSERT INTO learning_task_events (college_id, task_id, student_id, submission_id, actor_name, actor_role, event,
                         from_status, to_status, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)""",
                  [college_id, tid, sid[key], sub_id, actor, role, name, frm, to, note, when])

        event("assigned", None, "pending", f"Due {due}", at(-8, "10:00"))
        if started:
            event("started", "pending", "in_progress", None, started, names[key], "student")
        last = None
        for n, (url, note, sub_status, feedback, corrections, score, sent, reviewed) in enumerate(attempts, start=1):
            sub = query_one(
                """INSERT INTO learning_task_submissions (college_id, task_id, student_id, attempt_no, submission_url, submission_note, status,
                       late, submitted_at, reviewer_name, decision, feedback, corrections, score, review_started_at, reviewed_at)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING id""",
                [college_id, tid, sid[key], n, url, note, sub_status, sent, "Demo Mentor" if reviewed else None,
                 {"approved": "approve", "revision_requested": "revise"}.get(sub_status), feedback, corrections, score, reviewed])
            event("resubmitted" if n > 1 else "submitted", "needs_revision" if n > 1 else "in_progress", "submitted", f"Attempt {n}", sent,
                  names[key], "student", sub["id"])
            if reviewed:
                event("approved" if sub_status == "approved" else "revision_requested", "under_review", "completed" if sub_status == "approved" else "needs_revision",
                      feedback, reviewed, sub_id=sub["id"])
            last = (url, note, feedback, corrections, score, sent, reviewed)
        if last:
            url, note, feedback, corrections, score, sent, reviewed = last
            query("""UPDATE learning_tasks SET submission_url = $1, submission_note = $2, submitted_at = $3, reviewer_feedback = $4, score = $5,
                     reviewed_at = $6, completed_at = CASE WHEN status = 'completed' THEN $6 END WHERE id = $7""",
                  [url or "", note or "", sent, "\n\n".join(x for x in (feedback, f"Corrections:\n{corrections}" if corrections else None) if x) or None,
                   score, reviewed, tid])

    sql_docs = [{"kind": "link", "title": "PostgreSQL tutorial: joins", "url": "https://www.postgresql.org/docs/current/tutorial-join.html"},
                {"kind": "link", "title": "SQLBolt interactive lessons", "url": "https://sqlbolt.com/"}]
    api_docs = [{"kind": "link", "title": "Express routing guide", "url": "https://expressjs.com/en/guide/routing.html"},
                {"kind": "link", "title": "REST API pagination patterns", "url": "https://developer.mozilla.org/en-US/docs/Web/HTTP/Status"}]
    task("student05", "SQL", "Solve 20 SQL join & aggregation problems", "practice", day(-3), "pending",
         "Solve 20 problems covering INNER/LEFT joins, GROUP BY with HAVING and window functions. Push your solutions as .sql files with a short README.",
         "Write correct multi-table joins without hints.\nUse GROUP BY / HAVING and one window function confidently.", sql_docs, priority="High")
    task("student05", "Java", "Spring Boot CRUD API with tests", "mini_project", day(6), "in_progress",
         "Build a CRUD API for a 'courses' resource with Spring Boot and JPA. Include at least five JUnit tests.",
         "Structure a layered Spring Boot service.\nWrite meaningful unit tests.", [{"kind": "link", "title": "Spring Boot guide", "url": "https://spring.io/guides/gs/rest-service"}],
         started=at(-4, "18:00"))
    task("student07", "Docker", "Containerise the IoT telemetry service", "mini_project", day(4), "submitted",
         "Write a multi-stage Dockerfile and a docker-compose file that runs the service with PostgreSQL. Document the commands in the README.",
         "Build small, reproducible images.\nRun a multi-container setup locally.", [{"kind": "link", "title": "Docker multi-stage builds", "url": "https://docs.docker.com/build/building/multi-stage/"}],
         started=at(-7, "17:00"), attempts=(
             ("https://github.com/docker/awesome-compose", "First version of the Dockerfile.", "revision_requested",
              "Good start, but the image is 1.2 GB.", "Use a multi-stage build and a slim base image.\nDo not copy node_modules into the image.", 55, at(-5, "21:10"), at(-4, "11:00")),
             ("https://github.com/docker/awesome-compose", "Switched to a multi-stage build; image is now 180 MB. Added compose file.", "submitted",
              None, None, None, at(-1, "20:30"), None)))
    group = "seed-rest-api"
    task("student01", "Node.js", "REST API with pagination and validation", "mini_project", day(5), "in_progress",
         "Build an Express REST API for a 'jobs' resource with cursor pagination, request validation and error handling.",
         "Design paginated endpoints.\nValidate input and return consistent errors.", api_docs, group=group, started=at(-2, "19:00"))
    task("student07", "Node.js", "REST API with pagination and validation", "mini_project", day(5), "pending",
         "Build an Express REST API for a 'jobs' resource with cursor pagination, request validation and error handling.",
         "Design paginated endpoints.\nValidate input and return consistent errors.", api_docs, group=group)
    task("student01", "SQL", "Normalise the placement database schema", "practice", day(-6), "completed",
         "Take the provided flat placement spreadsheet and design a 3NF schema with keys and constraints.",
         "Apply normal forms and choose keys.", sql_docs, started=at(-10, "16:00"), attempts=(
             ("https://github.com/pallets/flask", "Schema diagram and DDL in /db.", "approved", "Clean 3NF design with sensible constraints.", None, 88,
              at(-7, "19:00"), at(-6, "10:30")),))
    task("student06", "SQL", "Mock SQL assessment (timed, 45 min)", "assessment", day(2), "pending",
         "Take the timed SQL assessment on the mock drive page and submit your score screenshot.",
         "Complete a timed SQL test above 70%.", [])

    # Attestation history: one approved claim and one returned for more evidence (with the student's original request kept).
    def attestation(key, skill_name, status, description, project, events, proficiency=None, comments=None, corrections=None):
        skill = query_one("SELECT * FROM skills WHERE student_id = $1 AND name = $2", [sid[key], skill_name])
        req = query_one(
            """INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, skill_id, skill_name,
                   description, evidence_ids_json, proficiency_level, outcome_notes, corrections, decided_by, decided_at, practical_status,
                   attempt_count, updated_at)
               VALUES ($1,$2,$3,'attestation',$4,$5,$6,$7,$8,$9,'[]',$10,$11,$12,$2,$13,'none',1,$13) RETURNING id""",
            [sid[key], mentor_user_id, college_id, f"Attestation: {skill_name}", project, status, (skill or {}).get("id"), skill_name,
             description, proficiency, comments, corrections, events[-1][1]])
        for event, when, actor, role, frm, to, text, corr in events:
            query("""INSERT INTO attestation_events (college_id, request_id, student_id, actor_name, actor_role, event, from_status, to_status,
                         proficiency_level, comments, corrections, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)""",
                  [college_id, req["id"], sid[key], actor, role, event, frm, to, proficiency if event == "approved" else None, text, corr, when])
        if skill and status == "completed":
            query("UPDATE skills SET proficiency_level = $1, attested_request_id = $2 WHERE id = $3", [proficiency, req["id"], skill["id"]])

    attestation("student01", "TypeScript", "completed",
                "Typed the whole service layer of our placement tracker in strict TypeScript, including generics for the repository pattern.",
                "https://github.com/microsoft/TypeScript",
                [("requested", at(-12, "10:00"), names["student01"], "student", None, "pending", "Requesting attestation for TypeScript.", None),
                 ("approved", at(-10, "15:30"), "Demo Mentor", "mentor", "pending", "completed",
                  "Walked through the generic repository code; strong understanding of strict typing.", None)],
                proficiency="Advanced", comments="Walked through the generic repository code; strong understanding of strict typing.")
    attestation("student01", "Docker", "resubmission_requested",
                "I containerised my Express API and run it with docker-compose alongside PostgreSQL.",
                "https://github.com/docker/awesome-compose",
                [("requested", at(-6, "09:00"), names["student01"], "student", None, "pending", "Please attest my Docker skills.", None),
                 ("resubmission_requested", at(-4, "17:00"), "Demo Mentor", "mentor", "pending", "resubmission_requested",
                  "The linked repo is a public sample, not your own work.",
                  "Link your own repository with the Dockerfile you wrote.\nAdd a short note on how you reduced the image size.")],
                comments="The linked repo is a public sample, not your own work.",
                corrections="Link your own repository with the Dockerfile you wrote.\nAdd a short note on how you reduced the image size.")

    for key, pct_scores in (("student05", (24, 15, 15)), ("student05", (14, 8, 9))):  # second attempt is the latest: a decline
        query(
            """INSERT INTO mock_attempts (mock_drive_id, student_id, college_id, target_role, aptitude_score, aptitude_total, machine_score, machine_total,
                   interview_score, interview_total, status, weak_topics_json, reason_codes_json, feedback)
               VALUES ($1,$2,$3,'Backend Developer',$4,30,$5,20,$6,20,'Completed',$7,'[]',$8)""",
            [mock_drive_id, sid[key], college_id, *pct_scores, json.dumps(["SQL Joins", "OOP"]), "Machine-scored mock attempt."],
        )

    for key, title, mtype, when, status, notes, concerns, recs, follow, fstatus in (
        ("student05", "Readiness recovery plan", "Academic support", at(-6, "15:00"), "completed",
         "Agreed a 3-week SQL + Java plan; backlog exam prep discussed.",
         "Worried the backlog exam clashes with the mock drive week.",
         "Finish the SQL joins task first, then one timed mock per week.", day(-1), "pending"),
        ("student01", "Docker evidence review", "Technical review", at(2, "16:00"), "scheduled", None, None, None, None, "none"),
        ("student06", "Interview preparation check-in", "Career guidance", at(4, "11:30"), "scheduled", None, None, None, None, "none"),
    ):
        hist = [{"at": f"{now_iso}", "by": "Seed", "event": "Scheduled", "note": f"Scheduled for {when}"}]
        if status == "completed":
            hist.append({"at": f"{now_iso}", "by": "Seed", "event": "Marked completed", "note": f"Follow-up set for {follow}"})
        query(
            """INSERT INTO mentor_meetings (college_id, mentor_id, student_id, title, meeting_type, scheduled_at, duration_minutes, mode, location,
                   agenda, status, notes, student_concerns, recommendations, follow_up_date, follow_up_status, history_json, created_by, created_at, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,30,'Online','Google Meet',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)""",
            [college_id, mentor_id, sid[key], title, mtype, when, f"Agenda: {title}.", status, notes, concerns, recs, follow, fstatus,
             json.dumps(hist), mentor_user_id, now_iso],
        )

    s05 = query_one("SELECT readiness_score FROM student_profiles WHERE id = $1", [sid["student05"]]) or {}
    query(
        """INSERT INTO student_interventions (college_id, student_id, mentor_id, reason, status, priority, follow_up_date, readiness_before,
               skills_before_count, action_plan, learning_gaps, observations, history_json, created_by, created_at, updated_at)
           VALUES ($1,$2,$3,$4,'In Progress','High',$5,$6,0,$7,$8,$9,$10,$11,$12,$12)""",
        [college_id, sid["student05"], mentor_id, "Readiness declined after the second mock attempt", day(5), float(s05.get("readiness_score") or 0),
         "Daily SQL joins practice set; resubmit the OOP task; one timed mock per week.",
         "SQL joins and OOP design scored lowest in both mock attempts; no verified backend skill yet.",
         "Engaged in sessions but submits late; needs smaller weekly targets.",
         json.dumps([{"at": now_iso, "by": "Seed", "status": "In Progress", "note": "Intervention opened"}]), mentor_user_id, now_iso],
    )

    prog_id = query_one(
        """INSERT INTO mentor_training_programmes (college_id, mentor_id, title, skill_area, scheduled_date, end_date, status, participants_count,
               completion_rate, description, mode) VALUES ($1,$2,'SQL Mastery Sprint','SQL & Databases',$3,$4,'active',0,0,$5,'Hybrid') RETURNING id""",
        [college_id, mentor_id, day(-7), day(14), "Three-week sprint: joins, window functions, indexing and a graded capstone."],
    )["id"]
    for key, status, progress in (("student05", "in_progress", 35), ("student06", "in_progress", 60), ("student01", "enrolled", 10)):
        query("""INSERT INTO mentor_programme_enrollments (college_id, programme_id, student_id, status, progress, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$6)""", [college_id, prog_id, sid[key], status, progress, now_iso])
    query("UPDATE mentor_training_programmes SET participants_count = 3, completion_rate = 35 WHERE id = $1", [prog_id])

    query(
        """INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at, mode, location, updated_at)
           VALUES ($1,$2,$3,'viva','React + TypeScript project viva','https://github.com/vitejs/vite','scheduled',$4,'Offline','Lab 2',$5)""",
        [sid["student06"], mentor_user_id, college_id, at(3, "14:00"), now_iso],
    )
    # A walkthrough that needed a follow-up attempt (attempt 1 evaluated; attempt 2 scheduled at the same project).
    first_viva = query_one(
        """INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at, mode, location,
               instructions, source_type, source_label, subject_key, score, outcome_notes, decided_by, decided_at, duration_minutes, updated_at, created_at)
           VALUES ($1,$2,$3,'walkthrough','Library management API walkthrough','https://github.com/expressjs/express','follow_up',$4,'Online',
               'Google Meet',$5,'github','GitHub project','url:github.com/expressjs/express',45,$6,$2,$7,30,$7,$7) RETURNING id""",
        [sid["student05"], mentor_user_id, college_id, at(-5, "11:00"), "Walk through the routing layer and your SQL schema.",
         "Follow-up attempt needed: 9/20 (45.0%)", now_iso],
    )["id"]
    query("""INSERT INTO viva_events (college_id, request_id, student_id, actor_id, actor_name, event, from_status, to_status, scheduled_to, note, created_at)
             VALUES ($1,$2,$3,$4,'Demo Mentor','scheduled',NULL,'scheduled',$5,'Walk through the routing layer and your SQL schema.',$6),
                    ($1,$2,$3,$4,'Demo Mentor','evaluated','scheduled','follow_up',NULL,'Follow-up attempt needed: 9/20 (45.0%)',$6)""",
          [college_id, first_viva, sid["student05"], mentor_user_id, at(-5, "11:00"), now_iso])
    query(
        """INSERT INTO viva_evaluations (college_id, request_id, student_id, mentor_id, evaluator_id, evaluator_name, subject_key, subject_label, attempt_no,
               questions_json, rubric_json, understanding, explanation, total_score, max_score, score_pct, previous_score_pct, trend, verdict, outcome,
               code_reviewed, code_notes, observations, comments, strengths, recommendations, created_at)
           VALUES ($1,$2,$3,$4,$5,'Demo Mentor','url:github.com/expressjs/express','GitHub project',1,$6,$7,2,2,9,20,45.0,NULL,'first',
               'Needs improvement','follow_up',TRUE,'Routes are copied from a tutorial; error handling is missing.',
               'Could explain the routes but not why the schema joins three tables for a simple lookup.',NULL,'Clear REST naming.',
               'Normalise the schema and add an error-handling middleware, then walk me through it again.',$8)""",
        [college_id, first_viva, sid["student05"], mentor_id, mentor_user_id,
         json.dumps([{"question": "Why three joins for a book lookup?", "answer": "I followed the tutorial.", "rating": 1, "notes": None},
                     {"question": "How are errors returned to the client?", "answer": "Express shows them.", "rating": 2, "notes": "No middleware"}]),
         json.dumps({"understanding": 2, "walkthrough": 2, "ownership": 3, "questions": 2}), now_iso],
    )
    query(
        """INSERT INTO mentor_requests (student_id, mentor_id, college_id, request_type, title, artifact_url, status, scheduled_at, mode, location,
               instructions, source_type, source_label, subject_key, previous_request_id, duration_minutes, reschedule_count, updated_at, created_at)
           VALUES ($1,$2,$3,'walkthrough','Library management API walkthrough','https://github.com/expressjs/express','scheduled',$4,'Online',
               'Google Meet','Show the normalised schema and the new error middleware.','github','GitHub project',
               'url:github.com/expressjs/express',$5,30,0,$6,$6)""",
        [sid["student05"], mentor_user_id, college_id, at(-1, "16:00"), first_viva, now_iso],
    )

    # Interview rubric reports: two mentor-led mock interviews for student06, the second one better.
    def criteria(scores, note):
        keys = ("communication", "technical_knowledge", "problem_solving", "coding_ability", "project_explanation", "confidence_presentation")
        return json.dumps({k: {"score": v, "comments": f"{note} ({k.replace('_', ' ')}).", "strengths": None, "improvements": None}
                           for k, v in zip(keys, scores)})
    for title, when, scores, readiness, strengths, weaknesses, recs in (
        ("Mock technical interview 1", day(-20), (5, 5, 4, 5, 6, 4), "Needs more practice", "Explains own React project well.",
         "Hesitant; weak on algorithms.", "Daily DSA practice; record two mock answers a week."),
        ("Mock technical interview 2", day(-3), (7, 6, 6, 6, 8, 6), "Nearly ready", "Much more structured answers.",
         "Still slow on dynamic programming.", "Two DP problems a day; one more mock in two weeks."),
    ):
        total = sum(scores)
        query("""INSERT INTO interview_reviews (college_id, student_id, mentor_id, mentor_name, source_type, title, interview_date, criteria_json,
                     overall_score, max_score, overall_pct, readiness, strengths, weaknesses, recommendations, summary, created_at)
                 VALUES ($1,$2,$3,'Demo Mentor','live',$4,$5,$6,$7,60,$8,$9,$10,$11,$12,NULL,$13)""",
              [college_id, sid["student06"], mentor_id, title, when, criteria(scores, title), total, round(total * 100 / 60, 1), readiness,
               strengths, weaknesses, recs, f"{when}T18:00:00Z"])

    query(
        """INSERT INTO mentor_feedback (college_id, mentor_id, student_id, category, rating, strengths, improvements, comments, shared_with_student, created_at)
           VALUES ($1,$2,$3,'Technical',3,'Consistent attendance; good Java basics.','SQL joins and time management on tests.','Follow the sprint plan.',TRUE,$4)""",
        [college_id, mentor_id, sid["student05"], now_iso],
    )

    # Progress history: where each student stood when mentorship began (30 days ago), so the progress module has a baseline.
    for key, readiness_shift, downgrade in (("student01", -12, True), ("student05", 6, False), ("student06", -9, True), ("student07", -4, False)):
        from .services.consistency import compute_canonical_readiness
        prof = query_one("SELECT * FROM student_profiles WHERE id = $1", [sid[key]])
        compute_canonical_readiness(prof, query_all("SELECT * FROM skills WHERE student_id = $1", [sid[key]]),
                                    query_all("SELECT * FROM evidence_items WHERE student_id = $1", [sid[key]]),
                                    query_all("SELECT * FROM mock_attempts WHERE student_id = $1 ORDER BY id DESC", [sid[key]]), persist=True)
        query("DELETE FROM progress_snapshots WHERE student_id = $1", [sid[key]])  # the recalculation above is not history
        st_row = query_one("SELECT readiness_score FROM student_profiles WHERE id = $1", [sid[key]]) or {}
        skill_rows = query_all("SELECT name, state, proficiency_level, confidence FROM skills WHERE student_id = $1", [sid[key]])
        then = {k["name"]: {"state": "Evidence-linked" if downgrade and k.get("state") == "Verified" else k.get("state"),
                            "proficiency": None if downgrade else k.get("proficiency_level"), "confidence": k.get("confidence")} for k in skill_rows}
        query("""INSERT INTO progress_snapshots (college_id, student_id, readiness, components_json, verified_skills, pending_skills, skills_json,
                     assessment_pct, task_completion_pct, source, created_at) VALUES ($1,$2,$3,'{}',$4,$5,$6,NULL,NULL,'mentorship_start',$7)""",
              [college_id, sid[key], max(0, min(100, float(st_row.get("readiness_score") or 0) + readiness_shift)),
               len([v for v in then.values() if v["state"] == "Verified"]), len([v for v in then.values() if v["state"] != "Verified"]),
               json.dumps(then, sort_keys=True), f"{at(-30, '09:00')}:00Z"])
    # the seeded intervention opened at the student's (recalculated) readiness
    query("""UPDATE student_interventions SET readiness_before = (SELECT readiness_score FROM student_profiles WHERE id = $1)
             WHERE student_id = $1""", [sid["student05"]])
