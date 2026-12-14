"""Fulfill requirement coverage gaps: Postgres RLS, per-tenant limits/keys, JD sources, minor camera guard."""

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

from alembic import op

RLS_TABLES = (
    "student_profiles",
    "skills",
    "evidence_items",
    "learning_tasks",
    "mock_drives",
    "mock_registrations",
    "mock_attempts",
    "eligibility_policies",
    "drives",
    "drive_applications",
    "appeals",
    "ai_approvals",
    "mentor_requests",
    "recruiter_shortlists",
    "bulk_mails",
    "notifications",
    "departments",
    "academic_years",
    "academic_batches",
    "mentors",
    "mentor_allocations",
    "student_interventions",
    "mock_interview_tests",
    "mock_interview_submissions",
    "jd_sources",
)


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE colleges
            ADD COLUMN IF NOT EXISTS rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
            ADD COLUMN IF NOT EXISTS quota_max_students INTEGER NOT NULL DEFAULT 5000,
            ADD COLUMN IF NOT EXISTS key_salt TEXT;

        ALTER TABLE student_profiles
            ADD COLUMN IF NOT EXISTS is_minor BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS guardian_consent_verified BOOLEAN NOT NULL DEFAULT FALSE;

        CREATE TABLE IF NOT EXISTS jd_sources (
            id SERIAL PRIMARY KEY,
            college_id INTEGER NOT NULL,
            company_name TEXT NOT NULL,
            role_title TEXT NOT NULL,
            source_url TEXT,
            jd_text TEXT,
            extracted_skills_json TEXT DEFAULT '[]',
            last_scanned_at TIMESTAMPTZ,
            scan_status TEXT DEFAULT 'pending',
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'campusproof_rls') THEN
                CREATE ROLE campusproof_rls NOLOGIN NOBYPASSRLS;
            END IF;
        END $$;
        GRANT USAGE ON SCHEMA public TO campusproof_rls;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO campusproof_rls;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO campusproof_rls;
        GRANT campusproof_rls TO CURRENT_USER;
        """
    )

    for tbl in RLS_TABLES:
        op.execute(
            f"""
            ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON {tbl};
            CREATE POLICY tenant_isolation ON {tbl}
                USING (
                    current_setting('app.college_id', true) IS NULL
                    OR current_setting('app.college_id', true) IN ('', '0')
                    OR college_id = NULLIF(current_setting('app.college_id', true), '')::integer
                )
                WITH CHECK (
                    current_setting('app.college_id', true) IS NULL
                    OR current_setting('app.college_id', true) IN ('', '0')
                    OR college_id = NULLIF(current_setting('app.college_id', true), '')::integer
                );
            """
        )


def downgrade() -> None:
    for tbl in RLS_TABLES:
        op.execute(
            f"""
            DROP POLICY IF EXISTS tenant_isolation ON {tbl};
            ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY;
            """
        )
    op.execute("DROP TABLE IF EXISTS jd_sources;")
