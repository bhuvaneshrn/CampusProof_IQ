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
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  quota_max_students INTEGER NOT NULL DEFAULT 5000,
  key_salt TEXT,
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
  consent_json TEXT DEFAULT '{"githubReadOnly":false,"recruiterVisible":false,"aiProfiling":false,"dpdpAccepted":false}',
  gender TEXT DEFAULT 'Other',
  category TEXT DEFAULT 'General',
  is_minor BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_consent_verified BOOLEAN NOT NULL DEFAULT FALSE,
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
  description TEXT,
  assigned_to INTEGER REFERENCES users(id),
  updated_at TIMESTAMP,
  resolved_at TIMESTAMP,
  closed_at TIMESTAMP,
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

CREATE TABLE IF NOT EXISTS ticket_messages (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id),
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL,
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS integration_events (
  id SERIAL PRIMARY KEY,
  connector TEXT NOT NULL,
  source TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  latency_ms INTEGER,
  status_code INTEGER,
  error TEXT,
  detail_json TEXT DEFAULT '{}',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS health_snapshots (
  id SERIAL PRIMARY KEY,
  overall TEXT NOT NULL,
  components_json TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS browser_check_runs (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL,
  commit_sha TEXT,
  started_at TEXT,
  finished_at TEXT,
  summary_json TEXT NOT NULL,
  results_json TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_by_name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS client_errors (
  id SERIAL PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  browser TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  source TEXT,
  page TEXT,
  browser_version TEXT,
  os TEXT,
  device TEXT,
  role TEXT,
  college_id INTEGER,
  occurrences INTEGER NOT NULL DEFAULT 1,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  resolved_at TEXT,
  UNIQUE (fingerprint, browser)
);

CREATE TABLE IF NOT EXISTS client_browser_daily (
  day TEXT NOT NULL,
  browser TEXT NOT NULL,
  major TEXT NOT NULL,
  os TEXT NOT NULL,
  device TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, browser, major, os, device)
);

-- ------------------------------------------------------------------------------------------------------------
-- Migrations 0005-0008 for the SQLite database (local development without DATABASE_URL, and the test suites).
-- PostgreSQL gets these from server/migrations/versions. SQLite has no ADD COLUMN IF NOT EXISTS, and a fresh
-- SQLite database never has these columns yet, so here they are plain ADD COLUMN. Keep in step with new migrations
-- (server/test/test_sqlite_schema.py fails when a migration's tables or columns are missing here).

-- 0005_placement_enhancements
ALTER TABLE student_profiles ADD COLUMN division TEXT DEFAULT 'A';
ALTER TABLE mock_drives ADD COLUMN academic_year TEXT DEFAULT '2026-27';
ALTER TABLE mock_drives ADD COLUMN month_label TEXT DEFAULT '2026-12';
ALTER TABLE mock_drives ADD COLUMN drive_category TEXT DEFAULT 'College Mock Drive';
ALTER TABLE mock_drives ADD COLUMN organizer TEXT DEFAULT 'T&P Cell';
ALTER TABLE mock_drives ADD COLUMN registration_deadline TEXT DEFAULT '2026-12-19';
ALTER TABLE mock_drives ADD COLUMN eligibility_policy_id INTEGER;
ALTER TABLE mock_drives ADD COLUMN coding_questions_json TEXT DEFAULT '[]';
ALTER TABLE mock_drives ADD COLUMN max_score INTEGER DEFAULT 100;
ALTER TABLE mock_registrations ADD COLUMN attendance TEXT DEFAULT 'present';
ALTER TABLE mock_registrations ADD COLUMN eligible BOOLEAN DEFAULT TRUE;
ALTER TABLE mock_registrations ADD COLUMN eligibility_reason TEXT;
ALTER TABLE mock_registrations ADD COLUMN qualified BOOLEAN DEFAULT FALSE;
ALTER TABLE mock_attempts ADD COLUMN coding_score INTEGER DEFAULT 0;
ALTER TABLE mock_attempts ADD COLUMN coding_total INTEGER DEFAULT 30;
ALTER TABLE mock_attempts ADD COLUMN coding_submissions_json TEXT DEFAULT '[]';
ALTER TABLE mock_attempts ADD COLUMN round_scores_json TEXT DEFAULT '{}';
ALTER TABLE mock_attempts ADD COLUMN qualified BOOLEAN DEFAULT FALSE;
ALTER TABLE mock_attempts ADD COLUMN month_label TEXT;
ALTER TABLE mock_attempts ADD COLUMN academic_year TEXT DEFAULT '2026-27';
ALTER TABLE drives ADD COLUMN drive_category TEXT DEFAULT 'Company Recruitment Drive';
ALTER TABLE drives ADD COLUMN academic_year TEXT DEFAULT '2026-27';
ALTER TABLE drives ADD COLUMN month_label TEXT DEFAULT '2026-12';
ALTER TABLE drives ADD COLUMN organizer TEXT DEFAULT 'T&P Cell';
ALTER TABLE drives ADD COLUMN registration_deadline TEXT;
ALTER TABLE drives ADD COLUMN rounds_config_json TEXT DEFAULT '["Aptitude","Technical","HR"]';
ALTER TABLE drives ADD COLUMN status_override TEXT;
ALTER TABLE drive_applications ADD COLUMN attendance TEXT DEFAULT 'registered';
ALTER TABLE drive_applications ADD COLUMN assessment_score REAL DEFAULT 0;
ALTER TABLE drive_applications ADD COLUMN assessment_qualified BOOLEAN DEFAULT FALSE;
ALTER TABLE drive_applications ADD COLUMN round_results_json TEXT DEFAULT '{}';
ALTER TABLE drive_applications ADD COLUMN rejection_reason TEXT;
ALTER TABLE drive_applications ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
CREATE TABLE IF NOT EXISTS mentors (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  college_id INTEGER REFERENCES colleges(id),
  name TEXT NOT NULL,
  email TEXT,
  mentor_type TEXT NOT NULL DEFAULT 'College Mentor',
  department TEXT,
  skills_json TEXT DEFAULT '[]',
  programmes_json TEXT DEFAULT '[]',
  max_capacity INTEGER DEFAULT 15,
  status TEXT DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS mentor_allocations (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  skill_focus TEXT,
  programme TEXT,
  status TEXT DEFAULT 'active',
  assigned_by INTEGER,
  recommended_by INTEGER,
  notes TEXT,
  follow_up_date TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS mentor_training_programmes (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  skill_area TEXT,
  scheduled_date TEXT,
  status TEXT DEFAULT 'active',
  participants_count INTEGER DEFAULT 0,
  completion_rate INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS student_interventions (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status TEXT DEFAULT 'Pending',
  priority TEXT DEFAULT 'Medium',
  follow_up_date TEXT,
  readiness_before REAL DEFAULT 0,
  readiness_after REAL,
  skills_before_count INTEGER DEFAULT 0,
  skills_after_count INTEGER,
  action_plan TEXT,
  outcome_notes TEXT,
  history_json TEXT DEFAULT '[]',
  created_by INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_mentors_college ON mentors (college_id);
CREATE INDEX IF NOT EXISTS idx_mentor_allocations_college ON mentor_allocations (college_id, mentor_id, student_id);
CREATE INDEX IF NOT EXISTS idx_student_interventions_college ON student_interventions (college_id, student_id, status);

-- 0006_company_mock_drives
ALTER TABLE student_profiles ADD COLUMN twelfth_pct REAL DEFAULT 78.0;
ALTER TABLE mock_drives ADD COLUMN company_name TEXT;
ALTER TABLE mock_drives ADD COLUMN min_cgpa REAL;
ALTER TABLE mock_drives ADD COLUMN min_twelfth_pct REAL;
ALTER TABLE mock_drives ADD COLUMN requirement_pdf_url TEXT;
ALTER TABLE mock_drives ADD COLUMN requirement_text TEXT;
ALTER TABLE mock_attempts ADD COLUMN proctoring_status TEXT DEFAULT 'CLEAN';
ALTER TABLE mock_attempts ADD COLUMN esc_count INTEGER DEFAULT 0;

-- 0007_recruiter_mock_drives
ALTER TABLE mock_drives ADD COLUMN recruiter_id INTEGER;
ALTER TABLE mock_drives ADD COLUMN assigned_recruiter_id INTEGER;
ALTER TABLE mock_drives ADD COLUMN approval_status TEXT DEFAULT 'approved';
ALTER TABLE mock_drives ADD COLUMN scheduled_time TEXT DEFAULT '10:00 AM';
ALTER TABLE mock_drives ADD COLUMN duration_minutes INTEGER DEFAULT 60;
ALTER TABLE mock_drives ADD COLUMN paragraph_questions_json TEXT DEFAULT '[]';
ALTER TABLE mock_drives ADD COLUMN created_by_role TEXT DEFAULT 'tnp_officer';
ALTER TABLE mock_attempts ADD COLUMN paragraph_score INTEGER DEFAULT 0;
ALTER TABLE mock_attempts ADD COLUMN paragraph_total INTEGER DEFAULT 0;
ALTER TABLE mock_attempts ADD COLUMN paragraph_answers_json TEXT DEFAULT '[]';

-- 0008_student_contact_parent_details
ALTER TABLE student_profiles ADD COLUMN address TEXT;
ALTER TABLE student_profiles ADD COLUMN phone TEXT;
ALTER TABLE student_profiles ADD COLUMN parent_phone TEXT;
ALTER TABLE student_profiles ADD COLUMN parent_email TEXT;

-- 0010_college_admin_enhancements
ALTER TABLE departments ADD COLUMN coordinator_user_id INTEGER;
ALTER TABLE departments ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
CREATE TABLE IF NOT EXISTS academic_years (
  id SERIAL PRIMARY KEY,
  college_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  start_year INTEGER NOT NULL,
  end_year INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS academic_batches (
  id SERIAL PRIMARY KEY,
  college_id INTEGER NOT NULL,
  department_id INTEGER,
  department_code TEXT NOT NULL,
  academic_year_id INTEGER,
  batch_name TEXT NOT NULL,
  admission_year INTEGER NOT NULL,
  graduation_year INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE eligibility_policies ADD COLUMN effective_date TEXT;
ALTER TABLE eligibility_policies ADD COLUMN updated_by TEXT;
ALTER TABLE eligibility_policies ADD COLUMN updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE eligibility_policies ADD COLUMN is_university_policy BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE eligibility_policies ADD COLUMN acknowledged BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE eligibility_policies ADD COLUMN acknowledged_by TEXT;
ALTER TABLE eligibility_policies ADD COLUMN acknowledged_at TIMESTAMPTZ;

-- 0011_mentor_workspace
ALTER TABLE mentor_requests ADD COLUMN skill_id INTEGER;
ALTER TABLE mentor_requests ADD COLUMN mode TEXT;
ALTER TABLE mentor_requests ADD COLUMN location TEXT;
ALTER TABLE mentor_requests ADD COLUMN outcome_notes TEXT;
ALTER TABLE mentor_requests ADD COLUMN decided_by INTEGER;
ALTER TABLE mentor_requests ADD COLUMN decided_at TEXT;
ALTER TABLE mentor_requests ADD COLUMN updated_at TEXT;
ALTER TABLE mentor_requests ADD COLUMN skill_name TEXT;
ALTER TABLE mentor_requests ADD COLUMN description TEXT;
ALTER TABLE mentor_requests ADD COLUMN evidence_ids_json TEXT DEFAULT '[]';
ALTER TABLE mentor_requests ADD COLUMN proficiency_level TEXT;
ALTER TABLE mentor_requests ADD COLUMN observations TEXT;
ALTER TABLE mentor_requests ADD COLUMN corrections TEXT;
ALTER TABLE mentor_requests ADD COLUMN practical_status TEXT DEFAULT 'none';
ALTER TABLE mentor_requests ADD COLUMN practical_notes TEXT;
ALTER TABLE mentor_requests ADD COLUMN attempt_count INTEGER DEFAULT 1;
ALTER TABLE mentor_requests ADD COLUMN resubmission_due TEXT;
ALTER TABLE mentor_requests ADD COLUMN instructions TEXT;
ALTER TABLE mentor_requests ADD COLUMN source_type TEXT;
ALTER TABLE mentor_requests ADD COLUMN source_id INTEGER;
ALTER TABLE mentor_requests ADD COLUMN source_label TEXT;
ALTER TABLE mentor_requests ADD COLUMN subject_key TEXT;
ALTER TABLE mentor_requests ADD COLUMN cancel_reason TEXT;
ALTER TABLE mentor_requests ADD COLUMN cancelled_at TEXT;
ALTER TABLE mentor_requests ADD COLUMN reschedule_count INTEGER DEFAULT 0;
ALTER TABLE mentor_requests ADD COLUMN previous_request_id INTEGER;
ALTER TABLE mentor_requests ADD COLUMN duration_minutes INTEGER;
ALTER TABLE skills ADD COLUMN proficiency_level TEXT;
ALTER TABLE skills ADD COLUMN attested_request_id INTEGER;
ALTER TABLE learning_tasks ADD COLUMN assigned_by INTEGER;
ALTER TABLE learning_tasks ADD COLUMN mentor_id INTEGER;
ALTER TABLE learning_tasks ADD COLUMN priority TEXT DEFAULT 'Medium';
ALTER TABLE learning_tasks ADD COLUMN score INTEGER;
ALTER TABLE learning_tasks ADD COLUMN reviewed_at TEXT;
ALTER TABLE learning_tasks ADD COLUMN completed_at TEXT;
ALTER TABLE learning_tasks ADD COLUMN expected_outcomes TEXT;
ALTER TABLE learning_tasks ADD COLUMN resources_json TEXT DEFAULT '[]';
ALTER TABLE learning_tasks ADD COLUMN start_date TEXT;
ALTER TABLE learning_tasks ADD COLUMN assigned_at TEXT;
ALTER TABLE learning_tasks ADD COLUMN started_at TEXT;
ALTER TABLE learning_tasks ADD COLUMN submitted_at TEXT;
ALTER TABLE learning_tasks ADD COLUMN attempt_count INTEGER DEFAULT 0;
ALTER TABLE learning_tasks ADD COLUMN group_key TEXT;
ALTER TABLE learning_tasks ADD COLUMN updated_at TEXT;
ALTER TABLE mentor_allocations ADD COLUMN allocation_type TEXT DEFAULT 'General';
ALTER TABLE mentor_allocations ADD COLUMN started_at TEXT;
ALTER TABLE mentor_allocations ADD COLUMN ended_at TEXT;
ALTER TABLE mentor_allocations ADD COLUMN end_reason TEXT;
ALTER TABLE mentor_allocations ADD COLUMN reassigned_from_id INTEGER;
ALTER TABLE mentor_allocations ADD COLUMN approved_by INTEGER;
ALTER TABLE mentor_allocations ADD COLUMN approved_at TEXT;
ALTER TABLE mentor_allocations ADD COLUMN change_request TEXT;
ALTER TABLE mentor_allocations ADD COLUMN change_requested_at TEXT;
ALTER TABLE mentor_allocations ADD COLUMN history_json TEXT DEFAULT '[]';
ALTER TABLE mentor_allocations ADD COLUMN updated_at TEXT;
ALTER TABLE mentors ADD COLUMN bio TEXT;
ALTER TABLE mentors ADD COLUMN office_hours TEXT;
ALTER TABLE mentors ADD COLUMN phone TEXT;
ALTER TABLE mentor_training_programmes ADD COLUMN description TEXT;
ALTER TABLE mentor_training_programmes ADD COLUMN end_date TEXT;
ALTER TABLE mentor_training_programmes ADD COLUMN mode TEXT;
CREATE TABLE IF NOT EXISTS mentor_programme_enrollments (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  programme_id INTEGER REFERENCES mentor_training_programmes(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'enrolled',
  progress INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (programme_id, student_id));
CREATE TABLE IF NOT EXISTS mentor_meetings (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  meeting_type TEXT NOT NULL DEFAULT 'One-on-one',
  scheduled_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  mode TEXT NOT NULL DEFAULT 'Online',
  location TEXT,
  agenda TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  action_items TEXT,
  follow_up_date TEXT,
  follow_up_status TEXT NOT NULL DEFAULT 'none',
  follow_up_notes TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mentor_feedback (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'General',
  rating INTEGER,
  strengths TEXT,
  improvements TEXT,
  comments TEXT,
  shared_with_student BOOLEAN DEFAULT TRUE,
  related_type TEXT,
  related_id INTEGER,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mentor_evaluations (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  mentor_id INTEGER REFERENCES mentors(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  rubric_json TEXT NOT NULL DEFAULT '{}',
  total_score REAL NOT NULL DEFAULT 0,
  max_score REAL NOT NULL DEFAULT 0,
  verdict TEXT,
  comments TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_type, source_id, mentor_id));
CREATE TABLE IF NOT EXISTS learning_task_submissions (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  task_id INTEGER REFERENCES learning_tasks(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  submission_url TEXT,
  submission_note TEXT,
  file_url TEXT,
  file_name TEXT,
  status TEXT NOT NULL DEFAULT 'submitted',
  late BOOLEAN DEFAULT FALSE,
  submitted_at TEXT NOT NULL,
  reviewer_id INTEGER,
  reviewer_name TEXT,
  decision TEXT,
  feedback TEXT,
  corrections TEXT,
  score INTEGER,
  review_started_at TEXT,
  reviewed_at TEXT);
CREATE TABLE IF NOT EXISTS learning_task_events (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  task_id INTEGER REFERENCES learning_tasks(id) ON DELETE CASCADE,
  student_id INTEGER,
  submission_id INTEGER,
  actor_id INTEGER,
  actor_name TEXT,
  actor_role TEXT,
  event TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attestation_events (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  request_id INTEGER REFERENCES mentor_requests(id) ON DELETE CASCADE,
  student_id INTEGER,
  actor_id INTEGER,
  actor_name TEXT,
  actor_role TEXT,
  event TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  proficiency_level TEXT,
  comments TEXT,
  observations TEXT,
  corrections TEXT,
  score INTEGER,
  rubric_json TEXT,
  snapshot_json TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS github_verifications (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  evidence_id INTEGER,
  repo_url TEXT NOT NULL,
  decision TEXT NOT NULL,
  ownership TEXT,
  quality_rating INTEGER,
  contribution_pct REAL,
  observations TEXT,
  comments TEXT,
  skills_json TEXT DEFAULT '[]',
  analysis_json TEXT DEFAULT '{}',
  verifier_id INTEGER,
  verifier_name TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS viva_evaluations (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  request_id INTEGER REFERENCES mentor_requests(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  mentor_id INTEGER,
  evaluator_id INTEGER,
  evaluator_name TEXT,
  subject_key TEXT NOT NULL,
  subject_label TEXT,
  attempt_no INTEGER NOT NULL,
  questions_json TEXT DEFAULT '[]',
  rubric_json TEXT DEFAULT '{}',
  understanding INTEGER,
  explanation INTEGER,
  total_score REAL,
  max_score REAL,
  score_pct REAL,
  previous_score_pct REAL,
  trend TEXT,
  verdict TEXT,
  outcome TEXT,
  code_reviewed BOOLEAN DEFAULT FALSE,
  code_notes TEXT,
  observations TEXT,
  comments TEXT,
  strengths TEXT,
  recommendations TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS viva_events (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  request_id INTEGER REFERENCES mentor_requests(id) ON DELETE CASCADE,
  student_id INTEGER,
  actor_id INTEGER,
  actor_name TEXT,
  event TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  scheduled_from TEXT,
  scheduled_to TEXT,
  note TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assessment_reviews (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  attempt_id INTEGER REFERENCES mock_attempts(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  mentor_id INTEGER,
  mentor_name TEXT,
  version INTEGER NOT NULL,
  question_marks_json TEXT DEFAULT '[]',
  rubric_json TEXT DEFAULT '{}',
  machine_score REAL,
  machine_max REAL,
  mentor_score REAL,
  mentor_max REAL,
  mentor_pct REAL,
  verdict TEXT,
  final_result TEXT,
  strengths TEXT,
  weaknesses TEXT,
  comments TEXT,
  recommendations TEXT,
  recommended_tasks_json TEXT DEFAULT '[]',
  created_task_ids_json TEXT DEFAULT '[]',
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS interview_reviews (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  mentor_id INTEGER,
  mentor_name TEXT,
  source_type TEXT NOT NULL,
  source_id INTEGER,
  title TEXT NOT NULL,
  interview_date TEXT,
  criteria_json TEXT NOT NULL DEFAULT '{}',
  overall_score REAL,
  max_score REAL,
  overall_pct REAL,
  readiness TEXT,
  strengths TEXT,
  weaknesses TEXT,
  recommendations TEXT,
  summary TEXT,
  created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_viva_evaluations_subject ON viva_evaluations (student_id, subject_key, attempt_no);
CREATE INDEX IF NOT EXISTS idx_viva_events_request ON viva_events (request_id, id);
CREATE INDEX IF NOT EXISTS idx_assessment_reviews_attempt ON assessment_reviews (attempt_id, version);
CREATE INDEX IF NOT EXISTS idx_interview_reviews_student ON interview_reviews (student_id, id);
ALTER TABLE student_interventions ADD COLUMN learning_gaps TEXT;
ALTER TABLE student_interventions ADD COLUMN observations TEXT;
ALTER TABLE student_interventions ADD COLUMN closed_at TEXT;
ALTER TABLE mentor_meetings ADD COLUMN student_concerns TEXT;
ALTER TABLE mentor_meetings ADD COLUMN recommendations TEXT;
ALTER TABLE mentor_meetings ADD COLUMN history_json TEXT DEFAULT '[]';
ALTER TABLE mentor_meetings ADD COLUMN follow_up_completed_at TEXT;
ALTER TABLE mentor_meetings ADD COLUMN parent_meeting_id INTEGER;
CREATE TABLE IF NOT EXISTS progress_snapshots (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  readiness REAL,
  components_json TEXT DEFAULT '{}',
  verified_skills INTEGER,
  pending_skills INTEGER,
  skills_json TEXT DEFAULT '{}',
  assessment_pct REAL,
  task_completion_pct REAL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_progress_snapshots_student ON progress_snapshots (student_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attestation_events_request ON attestation_events (request_id, id);
CREATE INDEX IF NOT EXISTS idx_github_verifications_student ON github_verifications (student_id, id);
CREATE INDEX IF NOT EXISTS idx_learning_task_submissions_task ON learning_task_submissions (task_id, attempt_no);
CREATE INDEX IF NOT EXISTS idx_learning_task_events_task ON learning_task_events (task_id, id);
CREATE INDEX IF NOT EXISTS idx_learning_task_submissions_file ON learning_task_submissions (file_url);
CREATE INDEX IF NOT EXISTS idx_mentor_meetings_mentor ON mentor_meetings (mentor_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_mentor_feedback_mentor ON mentor_feedback (mentor_id, student_id);
CREATE INDEX IF NOT EXISTS idx_mentor_evaluations_mentor ON mentor_evaluations (mentor_id, source_type);
CREATE INDEX IF NOT EXISTS idx_learning_tasks_mentor ON learning_tasks (mentor_id, status);
CREATE INDEX IF NOT EXISTS idx_mentors_user ON mentors (user_id);
CREATE INDEX IF NOT EXISTS idx_mentor_allocations_student ON mentor_allocations (student_id, status);

-- 0012_department_coordinator
ALTER TABLE student_interventions ADD COLUMN category TEXT;
ALTER TABLE student_interventions ADD COLUMN objectives TEXT;
ALTER TABLE student_interventions ADD COLUMN expected_outcomes TEXT;
ALTER TABLE student_interventions ADD COLUMN flags_json TEXT DEFAULT '[]';
ALTER TABLE student_interventions ADD COLUMN assessment_before REAL;
ALTER TABLE student_interventions ADD COLUMN assessment_after REAL;
CREATE TABLE IF NOT EXISTS intervention_followups (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  intervention_id INTEGER REFERENCES student_interventions(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  scheduled_date TEXT NOT NULL,
  mode TEXT,
  agenda TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  readiness_at REAL,
  created_by INTEGER,
  created_by_name TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_intervention_followups_iv ON intervention_followups (intervention_id, scheduled_date)
;

-- 0013_student_portal
ALTER TABLE evidence_items ADD COLUMN description TEXT;
ALTER TABLE evidence_items ADD COLUMN file_name TEXT;
ALTER TABLE evidence_items ADD COLUMN version_no INTEGER DEFAULT 1;
ALTER TABLE evidence_items ADD COLUMN linked_project_id INTEGER;
ALTER TABLE evidence_items ADD COLUMN updated_at TEXT;
ALTER TABLE evidence_items ADD COLUMN decided_at TEXT;
ALTER TABLE appeals ADD COLUMN evidence_id INTEGER;
ALTER TABLE appeals ADD COLUMN appeal_type TEXT DEFAULT 'eligibility';
ALTER TABLE appeals ADD COLUMN additional_info TEXT;
ALTER TABLE appeals ADD COLUMN decided_at TEXT;
CREATE TABLE IF NOT EXISTS evidence_versions (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  evidence_id INTEGER REFERENCES evidence_items(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  title TEXT,
  description TEXT,
  file_url TEXT,
  file_name TEXT,
  source_url TEXT,
  linked_skills_json TEXT DEFAULT '[]',
  status TEXT,
  verifier_note TEXT,
  verified_by TEXT,
  change_note TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS eligibility_decisions (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  drive_kind TEXT NOT NULL,
  drive_id INTEGER NOT NULL,
  eligible BOOLEAN NOT NULL,
  rules_json TEXT DEFAULT '[]',
  mock_attempt_id INTEGER,
  mock_source_month TEXT,
  mock_pct REAL,
  trigger TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS coding_assessments (
  id SERIAL PRIMARY KEY,
  college_id INTEGER REFERENCES colleges(id),
  student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  language TEXT NOT NULL,
  topic TEXT,
  difficulty TEXT,
  source TEXT NOT NULL,
  questions_json TEXT NOT NULL DEFAULT '{}',
  drafts_json TEXT DEFAULT '{}',
  results_json TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  machine_score REAL,
  machine_max REAL,
  score_pct REAL,
  ai_feedback_json TEXT,
  ai_provider TEXT,
  evaluation_error TEXT,
  time_limit_minutes INTEGER DEFAULT 45,
  run_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT,
  submitted_at TEXT,
  completed_at TEXT,
  updated_at TEXT);
CREATE INDEX IF NOT EXISTS idx_evidence_versions_evidence ON evidence_versions (evidence_id, version_no);
CREATE INDEX IF NOT EXISTS idx_eligibility_decisions_student ON eligibility_decisions (student_id, drive_kind, drive_id, id);
CREATE INDEX IF NOT EXISTS idx_coding_assessments_student ON coding_assessments (student_id, id);
CREATE INDEX IF NOT EXISTS idx_appeals_evidence ON appeals (evidence_id);

-- 0014_invitation_campaigns
CREATE TABLE IF NOT EXISTS mail_templates (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        UNIQUE (college_id, name));
CREATE TABLE IF NOT EXISTS mail_contacts (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        company_name TEXT NOT NULL,
        contact_name TEXT,
        email TEXT NOT NULL,
        dedupe_key TEXT NOT NULL,
        basis TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        user_id INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        status_reason TEXT,
        status_at TEXT,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, dedupe_key));
CREATE TABLE IF NOT EXISTS mail_campaigns (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        template_id INTEGER,
        status TEXT NOT NULL DEFAULT 'draft',
        sandbox BOOLEAN DEFAULT TRUE,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        sent_at TEXT,
        cancelled_at TEXT);
CREATE TABLE IF NOT EXISTS mail_messages (
        id SERIAL PRIMARY KEY,
        campaign_id INTEGER REFERENCES mail_campaigns(id) ON DELETE CASCADE,
        college_id INTEGER REFERENCES colleges(id),
        contact_id INTEGER REFERENCES mail_contacts(id),
        email TEXT NOT NULL,
        company_name TEXT,
        message_id TEXT NOT NULL UNIQUE,
        reply_token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'queued',
        skip_reason TEXT,
        error TEXT,
        attempts INTEGER DEFAULT 0,
        subject TEXT,
        body TEXT,
        sent_at TEXT,
        delivered_at TEXT,
        bounced_at TEXT,
        updated_at TEXT);
CREATE TABLE IF NOT EXISTS mail_replies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        campaign_id INTEGER,
        message_row_id INTEGER,
        from_email TEXT NOT NULL,
        subject TEXT,
        body TEXT,
        received_at TEXT,
        match_method TEXT NOT NULL,
        match_confidence REAL,
        classification TEXT NOT NULL,
        reviewed BOOLEAN DEFAULT FALSE,
        dedupe_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, dedupe_hash));
CREATE INDEX IF NOT EXISTS idx_mail_messages_campaign ON mail_messages (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_mail_messages_contact ON mail_messages (contact_id, sent_at);
CREATE INDEX IF NOT EXISTS idx_mail_replies_campaign ON mail_replies (college_id, campaign_id);
-- 0015_credentials_taxonomy
CREATE TABLE IF NOT EXISTS credentials (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        skill_id INTEGER,
        credential_id TEXT NOT NULL UNIQUE,
        status_index INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'valid',
        issuer_did TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        valid_until TEXT,
        revoked_at TEXT,
        revoked_reason TEXT,
        revoked_by INTEGER,
        document_json TEXT NOT NULL,
        UNIQUE (college_id, status_index));
CREATE TABLE IF NOT EXISTS taxonomy_mappings (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        skill_key TEXT NOT NULL,
        standard TEXT NOT NULL,
        code TEXT NOT NULL,
        label TEXT NOT NULL,
        relation TEXT NOT NULL,
        source_note TEXT NOT NULL,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE (college_id, skill_key, standard, code));
CREATE INDEX IF NOT EXISTS idx_credentials_student ON credentials (college_id, student_id, skill_id);
-- 0016_job_postings
CREATE TABLE IF NOT EXISTS job_postings (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        title TEXT NOT NULL,
        company TEXT,
        source TEXT NOT NULL,
        source_url TEXT,
        content_hash TEXT NOT NULL,
        body TEXT NOT NULL,
        must_skills_json TEXT NOT NULL DEFAULT '[]',
        preferred_skills_json TEXT NOT NULL DEFAULT '[]',
        posted_at TEXT,
        ingested_at TEXT NOT NULL,
        ingested_by INTEGER,
        UNIQUE (college_id, content_hash));
CREATE INDEX IF NOT EXISTS idx_job_postings_time ON job_postings (college_id, ingested_at);
-- 0017_agent_actions
CREATE TABLE IF NOT EXISTS agent_actions (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        agent TEXT NOT NULL,
        action TEXT NOT NULL,
        subject_type TEXT,
        subject_id TEXT,
        student_id INTEGER,
        summary TEXT NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '{}',
        outputs_json TEXT NOT NULL DEFAULT '{}',
        confidence REAL,
        impact TEXT NOT NULL DEFAULT 'none',
        status TEXT NOT NULL DEFAULT 'applied',
        decided_by INTEGER,
        decided_by_name TEXT,
        decided_at TEXT,
        decision_note TEXT,
        created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_agent_actions_review ON agent_actions (college_id, status, impact);
-- 0018_privacy_lifecycle
CREATE TABLE IF NOT EXISTS consent_events (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        granted BOOLEAN NOT NULL,
        notice_version TEXT NOT NULL,
        via TEXT NOT NULL,
        created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS privacy_requests (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        request_type TEXT NOT NULL,
        details TEXT,
        status TEXT NOT NULL DEFAULT 'requested',
        executable_after TEXT,
        due_at TEXT,
        resolved_by INTEGER,
        resolved_at TEXT,
        resolution_note TEXT,
        created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS breach_incidents (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        data_categories_json TEXT NOT NULL DEFAULT '[]',
        affected_ids_json TEXT NOT NULL DEFAULT '[]',
        affected_all BOOLEAN NOT NULL DEFAULT FALSE,
        containment TEXT,
        status TEXT NOT NULL DEFAULT 'reported',
        board_deadline TEXT NOT NULL,
        contained_at TEXT,
        board_notified_at TEXT,
        principals_notified_at TEXT,
        closed_at TEXT,
        created_by INTEGER,
        created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fairness_reviews (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        dimension TEXT NOT NULL,
        outcome TEXT NOT NULL,
        group_name TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'open',
        decision TEXT,
        decision_note TEXT,
        opened_by INTEGER,
        decided_by INTEGER,
        decided_by_name TEXT,
        decided_at TEXT,
        created_at TEXT NOT NULL);
ALTER TABLE viva_evaluations ADD COLUMN live_modification_json TEXT;
ALTER TABLE viva_evaluations ADD COLUMN coherence_json TEXT;
ALTER TABLE viva_evaluations ADD COLUMN decision_basis TEXT;
CREATE TABLE IF NOT EXISTS application_stage_events (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        application_id INTEGER REFERENCES drive_applications(id) ON DELETE CASCADE,
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        drive_id INTEGER REFERENCES drives(id) ON DELETE CASCADE,
        from_stage TEXT,
        to_stage TEXT NOT NULL,
        actor_id INTEGER,
        actor_role TEXT,
        at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS higher_studies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        programme TEXT NOT NULL,
        institution TEXT NOT NULL,
        admission_year TEXT,
        proof_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        recorded_by INTEGER,
        recorded_at TEXT,
        reviewed_by INTEGER,
        reviewed_at TEXT,
        review_note TEXT);
ALTER TABLE student_profiles ADD COLUMN leetcode_source TEXT;
ALTER TABLE student_profiles ADD COLUMN leetcode_synced_at TEXT;
CREATE TABLE IF NOT EXISTS student_target_companies (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        company_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (student_id, company_name));
ALTER TABLE learning_tasks ADD COLUMN origin_type TEXT;
ALTER TABLE learning_tasks ADD COLUMN origin_id INTEGER;
ALTER TABLE learning_tasks ADD COLUMN origin_topic TEXT;
ALTER TABLE learning_tasks ADD COLUMN skill_state_at_creation TEXT;
ALTER TABLE learning_tasks ADD COLUMN skill_confidence_at_creation INTEGER;
ALTER TABLE eligibility_policies ADD COLUMN policy_key INTEGER;
ALTER TABLE eligibility_policies ADD COLUMN version_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE eligibility_policies ADD COLUMN min_readiness INTEGER NOT NULL DEFAULT 0;
ALTER TABLE eligibility_policies ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE eligibility_policies ADD COLUMN superseded_at TEXT;
ALTER TABLE eligibility_policies ADD COLUMN change_note TEXT;
ALTER TABLE eligibility_decisions ADD COLUMN policy_id INTEGER;
ALTER TABLE eligibility_decisions ADD COLUMN input_snapshot_json TEXT;
ALTER TABLE student_profiles ADD COLUMN github_verify_code TEXT;
ALTER TABLE student_profiles ADD COLUMN github_verify_issued_at TEXT;
ALTER TABLE student_profiles ADD COLUMN github_verified_username TEXT;
ALTER TABLE student_profiles ADD COLUMN github_verified_at TEXT;
ALTER TABLE student_profiles ADD COLUMN date_of_birth TEXT;
ALTER TABLE student_profiles ADD COLUMN guardian_json TEXT DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_consent_events_student ON consent_events (student_id, purpose);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_open ON privacy_requests (college_id, status);
-- 0028_mock_registration_windows (renumbered from main's 0014)
ALTER TABLE mock_drives ADD COLUMN registration_starts_at TEXT;
ALTER TABLE mock_drives ADD COLUMN registration_ends_at TEXT;
ALTER TABLE mock_interview_tests ADD COLUMN registration_starts_at TEXT;
ALTER TABLE mock_interview_tests ADD COLUMN registration_ends_at TEXT;

CREATE TABLE IF NOT EXISTS mock_interview_registrations (
    test_id INTEGER NOT NULL REFERENCES mock_interview_tests(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
    registered_at TEXT NOT NULL,
    PRIMARY KEY (test_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_mock_interview_registrations_student ON mock_interview_registrations (student_id);

CREATE TABLE IF NOT EXISTS jd_sources (
  id SERIAL PRIMARY KEY,
  college_id INTEGER NOT NULL,
  company_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  source_url TEXT,
  jd_text TEXT,
  extracted_skills_json TEXT DEFAULT '[]',
  last_scanned_at TIMESTAMP,
  scan_status TEXT DEFAULT 'pending',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE mock_interview_tests ADD COLUMN mock_drive_id INTEGER REFERENCES mock_drives(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_mock_interview_tests_drive ON mock_interview_tests (mock_drive_id);
ALTER TABLE student_profiles ADD COLUMN resume_name_check_json TEXT;

-- 0031_mock_round_sessions
CREATE TABLE IF NOT EXISTS mock_round_sessions (
  mock_drive_id INTEGER NOT NULL REFERENCES mock_drives(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL DEFAULT 0,
  round_key TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  answers_json TEXT,
  PRIMARY KEY (mock_drive_id, student_id, attempt_no, round_key)
);

-- 0032_custom_roles
CREATE TABLE IF NOT EXISTS custom_roles (
  role_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  must_json TEXT NOT NULL DEFAULT '[]',
  preferred_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'estimate',
  created_by INTEGER,
  created_at TEXT
);
