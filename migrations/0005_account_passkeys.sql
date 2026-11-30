-- Passkeys added on the account page by a signed-in user. Additive only.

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
