-- Organiser WebSockets per session, so a logout can close the sockets it opened in every room.
-- Additive only.
CREATE TABLE session_sockets (
  session_id TEXT NOT NULL,
  tournament_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, tournament_id)
);

CREATE INDEX session_sockets_expires_at ON session_sockets (expires_at);
CREATE INDEX sessions_expires_at ON sessions (expires_at);
CREATE INDEX auth_challenges_expires_at ON auth_challenges (expires_at);
