"""College Admin enhancements: academic years, batches, department coordinator/status, policy versioning."""

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

from alembic import op


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE departments
            ADD COLUMN IF NOT EXISTS coordinator_user_id INTEGER,
            ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

        CREATE TABLE IF NOT EXISTS academic_years (
            id SERIAL PRIMARY KEY,
            college_id INTEGER NOT NULL,
            label TEXT NOT NULL,
            start_year INTEGER NOT NULL,
            end_year INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE eligibility_policies
            ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS effective_date TEXT,
            ADD COLUMN IF NOT EXISTS updated_by TEXT,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
            ADD COLUMN IF NOT EXISTS is_university_policy BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS acknowledged BOOLEAN NOT NULL DEFAULT TRUE,
            ADD COLUMN IF NOT EXISTS acknowledged_by TEXT,
            ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS academic_batches;
        DROP TABLE IF EXISTS academic_years;
        """
    )
