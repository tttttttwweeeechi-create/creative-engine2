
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

CREATE TABLE IF NOT EXISTS ce_team_members (
 user_id UUID PRIMARY KEY REFERENCES ce_users(id) ON DELETE CASCADE,
 role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
 invited_by UUID REFERENCES ce_users(id) ON DELETE SET NULL,
 joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_team_invites (
 id UUID PRIMARY KEY, email TEXT NOT NULL, invite_code TEXT NOT NULL UNIQUE,
 invited_by UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 expires_at TIMESTAMPTZ NOT NULL, accepted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_team_projects (
 id UUID PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'Planning' CHECK (status IN ('Planning','In progress','Review','Complete')),
 created_by UUID NOT NULL REFERENCES ce_users(id), updated_by UUID NOT NULL REFERENCES ce_users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ce_assets (
 id UUID PRIMARY KEY,
 owner_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 mime_type TEXT NOT NULL,
 size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 8388608),
 storage_key TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(owner_id,storage_key)
);
CREATE INDEX IF NOT EXISTS ce_assets_owner_created_idx ON ce_assets(owner_id,created_at DESC);
