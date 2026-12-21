
CREATE TABLE IF NOT EXISTS ce_users (
 id UUID PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 display_name TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_projects (
 id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', project_data JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ce_projects_owner_updated_idx ON ce_projects(owner_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS ce_project_versions (
 id UUID PRIMARY KEY, project_id UUID NOT NULL REFERENCES ce_projects(id) ON DELETE CASCADE,
 owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, project_data JSONB NOT NULL, reason TEXT NOT NULL DEFAULT 'save',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ce_project_versions_owner_project_created_idx ON ce_project_versions(owner_id,project_id,created_at DESC);
CREATE TABLE IF NOT EXISTS ce_jobs (
 id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, status TEXT NOT NULL, input_data JSONB NOT NULL DEFAULT '{}'::jsonb,
 output_data JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ce_export_usage (
 owner_id UUID PRIMARY KEY REFERENCES ce_users(id) ON DELETE CASCADE,
 count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_export_reservations (
 id TEXT PRIMARY KEY, owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_export_receipts (
 id TEXT PRIMARY KEY, owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
