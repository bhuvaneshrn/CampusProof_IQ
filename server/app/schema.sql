CREATE TABLE IF NOT EXISTS universities (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  location TEXT,
  policies_json TEXT DEFAULT '{}',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS colleges (
  id SERIAL PRIMARY KEY,
  university_id INTEGER REFERENCES universities(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  city TEXT,
  tier TEXT DEFAULT 'Tier-1',
  branding_json TEXT DEFAULT '{}',
  policies_json TEXT DEFAULT '{}',
  status TEXT DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS departments (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  hod_name TEXT,
  batch_years_json TEXT DEFAULT '["2025","2026","2027"]'
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  university_id INTEGER REFERENCES universities(id),
  department TEXT,
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  mfa_enabled BOOLEAN DEFAULT FALSE,
  mfa_secret TEXT,
  mfa_last_step BIGINT,
  session_version INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS student_profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  roll_no TEXT,
  branch TEXT,
  batch_year TEXT DEFAULT '2026',
  cgpa REAL DEFAULT 0,
  backlogs INTEGER DEFAULT 0,
  target_roles_json TEXT DEFAULT '["Backend Developer"]',
  github_username TEXT,
  github_project_url TEXT,
  github_connected BOOLEAN DEFAULT FALSE,
  leetcode_username TEXT,
  leetcode_solved INTEGER DEFAULT 0,
  resume_text TEXT,
  resume_file_url TEXT,
  generated_resume_json TEXT DEFAULT '{}',
  placement_status TEXT DEFAULT 'unplaced',
  placed_company TEXT,
  placed_package_lpa REAL DEFAULT 0,
  readiness_score INTEGER DEFAULT 0,
  profile_completeness INTEGER DEFAULT 60,
  ai_overview_json TEXT DEFAULT '{}',
  consent_json TEXT DEFAULT '{"githubReadOnly":true,"recruiterVisible":true,"aiProfiling":true,"dpdpAccepted":true}',
  gender TEXT DEFAULT 'Other',
  category TEXT DEFAULT 'General',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS skills (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  name TEXT NOT NULL,
  taxonomy_code TEXT DEFAULT 'ESCO-ICT-001',
  state TEXT DEFAULT 'Claimed',
  source TEXT DEFAULT 'Self-declared',
  confidence INTEGER DEFAULT 50,
  evidence_summary TEXT,
  explanation TEXT,
  verified_by TEXT,
  verified_at TEXT,
  expires_at TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS evidence_items (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  source_url TEXT,
  qr_code_ref TEXT,
  file_url TEXT,
  linked_skills_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'Pending',
  ai_suggestion TEXT,
  verifier_note TEXT,
  verified_by TEXT,
  nda_declared BOOLEAN DEFAULT FALSE,
  security_scan_status TEXT DEFAULT 'Passed (Sanitized)',
  github_analysis_json TEXT DEFAULT '{}',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS learning_tasks (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  skill_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  task_type TEXT DEFAULT 'practice',
  due_date TEXT,
  status TEXT DEFAULT 'pending',
  submission_url TEXT,
  submission_note TEXT,
  reviewer_feedback TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mock_drives (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  title TEXT NOT NULL,
  target_role TEXT NOT NULL,
  rounds_count INTEGER DEFAULT 3,
  rounds_config_json TEXT DEFAULT '["Aptitude","Machine Test","Interview"]',
  scheduled_date TEXT DEFAULT '2026-12-20',
  description TEXT DEFAULT '',
  aptitude_questions_json TEXT DEFAULT '[]',
  machine_questions_json TEXT DEFAULT '[]',
  interview_questions_json TEXT DEFAULT '[]',
  retake_policy TEXT DEFAULT 'Allowed after 48h & 1 remediation task',
  status TEXT DEFAULT 'published',
  created_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mock_registrations (
  id SERIAL PRIMARY KEY,
  mock_drive_id INTEGER REFERENCES mock_drives(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  status TEXT DEFAULT 'registered',
  registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mock_attempts (
  id SERIAL PRIMARY KEY,
  mock_drive_id INTEGER REFERENCES mock_drives(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  target_role TEXT,
  aptitude_score INTEGER DEFAULT 0,
  aptitude_total INTEGER DEFAULT 30,
  machine_score INTEGER DEFAULT 0,
  machine_total INTEGER DEFAULT 20,
  interview_score INTEGER DEFAULT 0,
  interview_total INTEGER DEFAULT 20,
  status TEXT DEFAULT 'Completed',
  weak_topics_json TEXT DEFAULT '[]',
  reason_codes_json TEXT DEFAULT '[]',
  answers_json TEXT DEFAULT '{}',
  feedback TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS eligibility_policies (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  min_cgpa REAL DEFAULT 6.5,
  max_backlogs INTEGER DEFAULT 0,
  allowed_branches_json TEXT DEFAULT '["CSE","IT","AIDS","EXTC"]',
  min_verified_skills INTEGER DEFAULT 2,
  min_mock_score INTEGER DEFAULT 30,
  rules_json TEXT DEFAULT '{}',
  created_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS drives (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  recruiter_id INTEGER,
  company_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  drive_date TEXT NOT NULL,
  room TEXT DEFAULT 'Placement Auditorium A',
  package_lpa REAL DEFAULT 8.5,
  location TEXT DEFAULT 'Mumbai / Hybrid',
  status TEXT DEFAULT 'approved',
  must_have_skills_json TEXT DEFAULT '[]',
  preferred_skills_json TEXT DEFAULT '[]',
  eligibility_policy_id INTEGER REFERENCES eligibility_policies(id),
  jd_version TEXT DEFAULT 'v1.0',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS drive_applications (
  id SERIAL PRIMARY KEY,
  drive_id INTEGER REFERENCES drives(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  eligible BOOLEAN DEFAULT TRUE,
  rule_results_json TEXT DEFAULT '[]',
  policy_version TEXT DEFAULT 'v1.0',
  stage TEXT DEFAULT 'Registered',
  interview_slot TEXT,
  interview_feedback TEXT,
  offer_package_lpa REAL DEFAULT 0,
  offer_status TEXT DEFAULT 'none',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS appeals (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  drive_id INTEGER REFERENCES drives(id),
  decision_ref TEXT,
  reason TEXT NOT NULL,
  supporting_evidence_url TEXT,
  status TEXT DEFAULT 'open',
  officer_reason TEXT,
  deadline TEXT,
  reviewed_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ai_approvals (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  suggestion_type TEXT NOT NULL,
  title TEXT NOT NULL,
  ai_suggestion TEXT NOT NULL,
  evidence_summary TEXT,
  confidence INTEGER DEFAULT 80,
  impact_summary TEXT,
  status TEXT DEFAULT 'pending',
  officer_reason TEXT,
  decided_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mentor_requests (
  id SERIAL PRIMARY KEY,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  mentor_id INTEGER,
  college_id INTEGER REFERENCES colleges(id),
  request_type TEXT NOT NULL,
  title TEXT NOT NULL,
  artifact_url TEXT,
  status TEXT DEFAULT 'pending',
  score INTEGER,
  rubric_notes TEXT,
  scheduled_at TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recruiter_shortlists (
  id SERIAL PRIMARY KEY,
  recruiter_id INTEGER,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  drive_id INTEGER,
  match_reasons_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'shortlisted',
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bulk_mails (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  sender_id INTEGER,
  template_name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  segment TEXT NOT NULL,
  recipient_count INTEGER DEFAULT 0,
  status TEXT DEFAULT 'sent',
  sandbox_mode BOOLEAN DEFAULT TRUE,
  sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  college_id INTEGER,
  university_id INTEGER,
  actor_id INTEGER,
  actor_name TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details_json TEXT DEFAULT '{}',
  policy_version TEXT,
  prev_hash TEXT,
  entry_hash TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  college_id INTEGER,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT DEFAULT 'info',
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id SERIAL PRIMARY KEY,
  college_id INTEGER,
  user_id INTEGER,
  subject TEXT NOT NULL,
  category TEXT DEFAULT 'Technical',
  priority TEXT DEFAULT 'Medium',
  status TEXT DEFAULT 'open',
  metadata_json TEXT DEFAULT '{}',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  session_type TEXT DEFAULT 'chatbot',
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mock_interview_tests (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  title TEXT NOT NULL,
  target_role TEXT DEFAULT 'Software Engineer',
  scheduled_at TEXT DEFAULT '2026-12-20 10:00 AM',
  duration_minutes INTEGER DEFAULT 25,
  question_count INTEGER DEFAULT 5,
  assignment_scope TEXT DEFAULT 'all',
  assigned_student_ids_json TEXT DEFAULT '[]',
  instructions TEXT DEFAULT '',
  status TEXT DEFAULT 'scheduled',
  created_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS mock_interview_submissions (
  id SERIAL PRIMARY KEY,
  test_id INTEGER REFERENCES mock_interview_tests(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  college_id INTEGER REFERENCES colleges(id),
  resume_text TEXT,
  resume_file_url TEXT,
  questions_json TEXT DEFAULT '[]',
  answers_json TEXT DEFAULT '[]',
  evaluation_json TEXT DEFAULT '{}',
  total_score INTEGER DEFAULT 0,
  max_score INTEGER DEFAULT 100,
  status TEXT DEFAULT 'questions_generated',
  provider TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  evaluated_at TIMESTAMP
);
