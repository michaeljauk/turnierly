-- Access and registry: tournament visibility, helper links, passkeys, sessions, invites, setup.
-- Additive only: the previous Worker keeps running on this schema.

ALTER TABLE tournaments ADD COLUMN visibility TEXT NOT NULL DEFAULT 'draft'
  CHECK (visibility IN ('draft', 'public'));
ALTER TABLE tournaments ADD COLUMN venue TEXT;

-- One row once the first admin exists. The primary key makes a second setup fail.
CREATE TABLE setup (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  completed_at TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id)
);

-- WebAuthn credentials. `id` is the credential id (base64url), `public_key` the COSE key
-- (base64url). `counter` is the last signature counter the authenticator reported.
CREATE TABLE passkey_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT
);

CREATE INDEX passkey_credentials_user_id ON passkey_credentials (user_id);

-- Server-side sessions. The cookie carries the signed id; revoking the row ends the session.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at INTEGER NOT NULL,
  revoked_at TEXT
);

CREATE INDEX sessions_user_id ON sessions (user_id);

-- Single-use WebAuthn challenges. A ceremony deletes its row when it verifies.
CREATE TABLE auth_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('setup', 'invite', 'login')),
  -- For setup and invite: the user id and display name the new credential belongs to.
  user_id TEXT,
  display_name TEXT,
  expires_at INTEGER NOT NULL
);

-- Admin invites: single use, with an expiry. Only the SHA-256 hash of the token is stored.
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id),
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'organiser')),
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  used_by TEXT REFERENCES users (id)
);

-- Helper links grant result entry for one tournament. Only the SHA-256 hash of the token is
-- stored. The tournament's Durable Object writes these rows.
CREATE TABLE helper_links (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments (id),
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at TEXT
);

CREATE INDEX helper_links_tournament_id ON helper_links (tournament_id);
