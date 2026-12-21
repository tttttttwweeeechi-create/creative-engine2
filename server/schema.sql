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
CREATE TABLE IF NOT EXISTS ce_jobs (
 id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, status TEXT NOT NULL, input_data JSONB NOT NULL DEFAULT '{}'::jsonb,
 output_data JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);