-- Account security: when a session last proved a real authentication, and passkeys added on
-- the account page by a signed-in user. Additive only.

-- Unix seconds of the last real authentication behind the session (a passkey with user
-- verification, or an OIDC token with a fresh auth_time). NULL for a silent provider sign-in.
-- Linking an account, adding a passkey and removing a sign-in method need a recent value.
ALTER TABLE sessions ADD COLUMN auth_at INTEGER;

-- Single-use WebAuthn challenges for an added passkey. Bound to the session that asked for it, so
-- a challenge cannot add a passkey to another user. Separate from auth_challenges, whose purpose
-- check cannot change without rebuilding the table.
CREATE TABLE account_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX account_challenges_expires_at ON account_challenges (expires_at);
CREATE INDEX account_challenges_session_id ON account_challenges (session_id);
