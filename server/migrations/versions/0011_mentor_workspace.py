"""Mentor / Assessor workspace: progress history snapshots, walkthrough/viva attempts, mentor assessment reviews, interview rubric reports,
attestation workflow with decision history, GitHub project verification history,
mentorship tasks with resources, outcomes and a full submission/review history, meetings and follow-ups, feedback, rubric evaluations, programme enrolments, allocation
lifecycle (typed, multi-mentor allocations with reassignment history and coordinator recommendations), and the
columns the mentor workflows need on existing tables (attestation decisions, mentor-assigned tasks, mentor profile).

New tables use ISO-8601 text timestamps so the same queries run on PostgreSQL and the SQLite dev database.
"""

from alembic import op

revision = "0011"
down_revision = "0010"


def upgrade():
    for col in ("skill_id INTEGER", "mode TEXT", "location TEXT", "outcome_notes TEXT",
                "decided_by INTEGER", "decided_at TEXT", "updated_at TEXT", "skill_name TEXT", "description TEXT",
                "evidence_ids_json TEXT DEFAULT '[]'", "proficiency_level TEXT", "observations TEXT", "corrections TEXT",
                "practical_status TEXT DEFAULT 'none'", "practical_notes TEXT", "attempt_count INTEGER DEFAULT 1",
                "resubmission_due TEXT", "instructions TEXT", "source_type TEXT", "source_id INTEGER", "source_label TEXT", "subject_key TEXT", "cancel_reason TEXT", "cancelled_at TEXT", "reschedule_count INTEGER DEFAULT 0", "previous_request_id INTEGER", "duration_minutes INTEGER"):
        op.execute(f"ALTER TABLE mentor_requests ADD COLUMN IF NOT EXISTS {col}")
    for col in ("assigned_by INTEGER", "mentor_id INTEGER", "priority TEXT DEFAULT 'Medium'", "score INTEGER",
                "reviewed_at TEXT", "completed_at TEXT", "expected_outcomes TEXT", "resources_json TEXT DEFAULT '[]'",
                "start_date TEXT", "assigned_at TEXT", "started_at TEXT", "submitted_at TEXT",
                "attempt_count INTEGER DEFAULT 0", "group_key TEXT", "updated_at TEXT"):
        op.execute(f"ALTER TABLE learning_tasks ADD COLUMN IF NOT EXISTS {col}")
    for col in ("allocation_type TEXT DEFAULT 'General'", "started_at TEXT", "ended_at TEXT", "end_reason TEXT", "reassigned_from_id INTEGER", "approved_by INTEGER", "approved_at TEXT", "change_request TEXT", "change_requested_at TEXT", "history_json TEXT DEFAULT '[]'", "updated_at TEXT"):
        op.execute(f"ALTER TABLE mentor_allocations ADD COLUMN IF NOT EXISTS {col}")
    for col in ("proficiency_level TEXT", "attested_request_id INTEGER"):
        op.execute(f"ALTER TABLE skills ADD COLUMN IF NOT EXISTS {col}")
    for col in ("bio TEXT", "office_hours TEXT", "phone TEXT"):
        op.execute(f"ALTER TABLE mentors ADD COLUMN IF NOT EXISTS {col}")
    for col in ("description TEXT", "end_date TEXT", "mode TEXT"):
        op.execute(f"ALTER TABLE mentor_training_programmes ADD COLUMN IF NOT EXISTS {col}")

    op.execute("""CREATE TABLE IF NOT EXISTS mentor_programme_enrollments (
        id SERIAL PRIMARY KEY,
        college_id INTEGER REFERENCES colleges(id),
        programme_id INTEGER REFERENCES mentor_training_programmes(id) ON DELETE CASCADE,
        student_id INTEGER REFERENCES student_profiles(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'enrolled',
        progress INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (programme_id, student_id))""")

    op.execute("""CREATE TABLE IF NOT EXISTS mentor_meetings (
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
        updated_at TEXT NOT NULL)""")

    op.execute("""CREATE TABLE IF NOT EXISTS mentor_feedback (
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
        created_at TEXT NOT NULL)""")

    op.execute("""CREATE TABLE IF NOT EXISTS mentor_evaluations (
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
        UNIQUE (source_type, source_id, mentor_id))""")

    # Every submission attempt and its review is kept; learning_tasks holds only the current state.
    op.execute("""CREATE TABLE IF NOT EXISTS learning_task_submissions (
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
        reviewed_at TEXT)""")

    op.execute("""CREATE TABLE IF NOT EXISTS learning_task_events (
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
        created_at TEXT NOT NULL)""")

    # Attestation history: every request, decision, resubmission and practical assessment is kept.
    op.execute("""CREATE TABLE IF NOT EXISTS attestation_events (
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
        created_at TEXT NOT NULL)""")

    # GitHub project verification results (one row per verification; the evidence item holds the current status).
    op.execute("""CREATE TABLE IF NOT EXISTS github_verifications (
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
        created_at TEXT NOT NULL)""")

    # Walkthrough / viva attempts, mentor assessment reviews (kept apart from machine scores) and interview rubric reports.
    op.execute("""CREATE TABLE IF NOT EXISTS viva_evaluations (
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
      created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS viva_events (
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
      created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS assessment_reviews (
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
      created_at TEXT NOT NULL)""")
    op.execute("""CREATE TABLE IF NOT EXISTS interview_reviews (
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
      created_at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_viva_evaluations_subject ON viva_evaluations (student_id, subject_key, attempt_no)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_viva_events_request ON viva_events (request_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_assessment_reviews_attempt ON assessment_reviews (attempt_id, version)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_interview_reviews_student ON interview_reviews (student_id, id)")

    # Progress history (readiness / skills / assessment / task figures over time) and richer interventions & meetings.
    for col in ("learning_gaps TEXT", "observations TEXT", "closed_at TEXT"):
        op.execute(f"ALTER TABLE student_interventions ADD COLUMN IF NOT EXISTS {col}")
    for col in ("student_concerns TEXT", "recommendations TEXT", "history_json TEXT DEFAULT '[]'", "follow_up_completed_at TEXT",
                "parent_meeting_id INTEGER"):
        op.execute(f"ALTER TABLE mentor_meetings ADD COLUMN IF NOT EXISTS {col}")
    op.execute("""CREATE TABLE IF NOT EXISTS progress_snapshots (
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
      created_at TEXT NOT NULL)""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_progress_snapshots_student ON progress_snapshots (student_id, created_at)")

    op.execute("CREATE INDEX IF NOT EXISTS idx_attestation_events_request ON attestation_events (request_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_github_verifications_student ON github_verifications (student_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_learning_task_submissions_task ON learning_task_submissions (task_id, attempt_no)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_learning_task_events_task ON learning_task_events (task_id, id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_learning_task_submissions_file ON learning_task_submissions (file_url)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mentor_meetings_mentor ON mentor_meetings (mentor_id, status, scheduled_at)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mentor_feedback_mentor ON mentor_feedback (mentor_id, student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mentor_evaluations_mentor ON mentor_evaluations (mentor_id, source_type)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_learning_tasks_mentor ON learning_tasks (mentor_id, status)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mentors_user ON mentors (user_id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_mentor_allocations_student ON mentor_allocations (student_id, status)")


def downgrade():
    raise RuntimeError("Downgrading would remove mentor meetings, feedback and evaluations.")
