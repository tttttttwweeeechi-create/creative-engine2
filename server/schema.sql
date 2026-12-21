CREATE TABLE IF NOT EXISTS ce_users (
 id UUID PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 display_name TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ce_users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE ce_users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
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

CREATE TABLE IF NOT EXISTS ce_workspaces (
 id UUID PRIMARY KEY,
 owner_id UUID NOT NULL UNIQUE REFERENCES ce_users(id) ON DELETE CASCADE,
 name TEXT NOT NULL DEFAULT 'My workspace',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ce_team_members (
 user_id UUID PRIMARY KEY REFERENCES ce_users(id) ON DELETE CASCADE,
 workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE,
 role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
 invited_by UUID REFERENCES ce_users(id) ON DELETE SET NULL,
 joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ce_team_members ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS ce_team_invites (
 id UUID PRIMARY KEY, workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE,
 email TEXT NOT NULL, invite_code TEXT NOT NULL UNIQUE,
 invited_by UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 expires_at TIMESTAMPTZ NOT NULL, accepted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ce_team_invites ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS ce_team_projects (
 id UUID PRIMARY KEY, workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE,
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'Planning' CHECK (status IN ('Planning','In progress','Review','Complete')),
 created_by UUID NOT NULL REFERENCES ce_users(id), updated_by UUID NOT NULL REFERENCES ce_users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ce_team_projects ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES ce_workspaces(id) ON DELETE CASCADE;

-- Keep existing single-workspace data together during the migration.
INSERT INTO ce_workspaces(id,owner_id,name)
SELECT gen_random_uuid(),m.user_id,'My workspace'
FROM ce_team_members m
WHERE m.role='owner' AND m.invited_by IS NULL
  AND NOT EXISTS (SELECT 1 FROM ce_workspaces w WHERE w.owner_id=m.user_id)
ON CONFLICT(owner_id) DO NOTHING;

UPDATE ce_team_members SET workspace_id=(SELECT id FROM ce_workspaces ORDER BY created_at,id LIMIT 1) WHERE workspace_id IS NULL;
UPDATE ce_team_invites SET workspace_id=(SELECT id FROM ce_workspaces ORDER BY created_at,id LIMIT 1) WHERE workspace_id IS NULL;
UPDATE ce_team_projects SET workspace_id=(SELECT id FROM ce_workspaces ORDER BY created_at,id LIMIT 1) WHERE workspace_id IS NULL;

ALTER TABLE ce_team_members ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE ce_team_invites ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE ce_team_projects ALTER COLUMN workspace_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS ce_team_members_workspace_idx ON ce_team_members(workspace_id,joined_at);
CREATE INDEX IF NOT EXISTS ce_team_invites_workspace_idx ON ce_team_invites(workspace_id,email,expires_at);
CREATE INDEX IF NOT EXISTS ce_team_projects_workspace_updated_idx ON ce_team_projects(workspace_id,updated_at DESC);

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

CREATE TABLE IF NOT EXISTS ce_auth_tokens (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES ce_users(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK (purpose IN ('email_verification','password_reset')),
 token_hash TEXT NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ce_auth_tokens_user_purpose_idx ON ce_auth_tokens(user_id,purpose,created_at DESC);
