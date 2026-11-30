-- Sign-in through an OpenID Connect provider (optional, see README). Additive only.

-- Accounts of an OIDC provider, linked to users. The pair of issuer and subject identifies the
-- account. It is never matched by email: an email address can change hands.
CREATE TABLE oidc_identities (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  -- Shown on the account page only. Never used to find a user.
  email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  UNIQUE (issuer, subject)
);

CREATE INDEX oidc_identities_user_id ON oidc_identities (user_id);

-- Single-use state of a running OIDC sign-in. The callback deletes the row before it checks the
-- answer. `id` is the `state` parameter; the browser holds it in a cookie too.
CREATE TABLE oidc_states (
  id TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'invite', 'link')),
  -- For 'invite': the SHA-256 hash of the invite token.
  invite_hash TEXT,
  -- For 'link': the signed-in user who links the account, and the session that started it.
  user_id TEXT,
  session_id TEXT,
  next_path TEXT,
  -- 1 when the callback must see a fresh authentication (auth_time): invite, link, reauth.
  fresh INTEGER NOT NULL DEFAULT 0,
  locale TEXT NOT NULL DEFAULT 'de',
  -- Unix seconds of the start: an auth_time from before it is no fresh authentication.
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX oidc_states_expires_at ON oidc_states (expires_at);

-- An account that a link flow verified, waiting for the user to confirm it on this site. Single
-- use and bound to the session that started the link; the callback never links on its own.
CREATE TABLE oidc_pending_links (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT,
  expires_at INTEGER NOT NULL
);

CREATE INDEX oidc_pending_links_expires_at ON oidc_pending_links (expires_at);
