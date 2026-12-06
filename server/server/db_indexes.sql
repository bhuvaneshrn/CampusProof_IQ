-- Performance indexes for CampusProof IQ (PostgreSQL / Neon). NOT applied automatically.
-- Safe & idempotent (IF NOT EXISTS), no data is modified, but it IS a schema change: review, then apply once:
--   set APPLY_PERF_INDEXES=true for one server start, or run this file in the Neon SQL editor.
-- Honest expectation: with a few hundred rows these change nothing measurable; they matter as data grows
-- (each lookup below is by student_id / college_id / user_id and is otherwise a sequential scan).
CREATE INDEX IF NOT EXISTS idx_skills_student ON skills (student_id);
CREATE INDEX IF NOT EXISTS idx_skills_college ON skills (college_id);
CREATE INDEX IF NOT EXISTS idx_learning_tasks_student ON learning_tasks (student_id);
CREATE INDEX IF NOT EXISTS idx_evidence_student ON evidence_items (student_id);
CREATE INDEX IF NOT EXISTS idx_evidence_college ON evidence_items (college_id);
CREATE INDEX IF NOT EXISTS idx_drive_apps_student ON drive_applications (student_id);
CREATE INDEX IF NOT EXISTS idx_drive_apps_drive ON drive_applications (drive_id);
CREATE INDEX IF NOT EXISTS idx_drive_apps_college ON drive_applications (college_id);
CREATE INDEX IF NOT EXISTS idx_appeals_student ON appeals (student_id);
CREATE INDEX IF NOT EXISTS idx_appeals_college ON appeals (college_id);
CREATE INDEX IF NOT EXISTS idx_mock_attempts_student ON mock_attempts (student_id);
CREATE INDEX IF NOT EXISTS idx_mock_regs_student ON mock_registrations (student_id);
CREATE INDEX IF NOT EXISTS idx_mock_regs_drive ON mock_registrations (mock_drive_id);
CREATE INDEX IF NOT EXISTS idx_drives_college_status ON drives (college_id, status);
CREATE INDEX IF NOT EXISTS idx_mock_drives_college ON mock_drives (college_id);
CREATE INDEX IF NOT EXISTS idx_student_profiles_college ON student_profiles (college_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_chat_user_session ON chat_messages (user_id, session_type, id);
CREATE INDEX IF NOT EXISTS idx_mock_interview_tests_college ON mock_interview_tests (college_id);
CREATE INDEX IF NOT EXISTS idx_mock_interview_subs_student ON mock_interview_submissions (student_id, test_id);
CREATE INDEX IF NOT EXISTS idx_users_college_role ON users (college_id, role);a