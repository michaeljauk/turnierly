import { randomToken, signPayload, verifyPayload } from "./crypto";

/**
 * Organiser sessions. The cookie carries a signed session id; the row in D1 decides whether it
 * is still valid, so logging out or removing a user ends the session at once.
 */
export const SESSION_COOKIE = "__Host-turnierly_session";
/** Twelve hours: one tournament day. */
export const SESSION_TTL_SECONDS = 60 * 60 * 12;

export type Role = "admin" | "organiser";

export interface SessionUser {
  sessionId: string;
  userId: string;
  orgId: string;
  role: Role;
  displayName: string;
}

interface SessionPayload {
  sid: string;
  exp: number;
}

export class ConfigError extends Error {}

/** The signing key. A short or missing secret is a configuration error, never a fallback. */
export function sessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new ConfigError("SESSION_SECRET must be set to at least 32 characters");
  }
  return secret;
}

/** Inserts a session row and returns the signed cookie value. */
export async function createSession(
  env: Env,
  userId: string,
  now = Date.now(),
): Promise<{ id: string; cookie: string; exp: number }> {
  const id = randomToken();
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS;
  await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(id, userId, exp)
    .run();
  return { id, cookie: await signPayload({ sid: id, exp }, sessionSecret(env)), exp };
}

/** The signed-in user, or null for a missing, tampered, expired or revoked session. */
export async function readSession(
  env: Env,
  cookie: string | undefined,
  now = Date.now(),
): Promise<SessionUser | null> {
  const payload = await verifyPayload<SessionPayload>(cookie, sessionSecret(env), now);
  if (!payload || typeof payload.sid !== "string") return null;
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, u.id AS user_id, u.org_id, u.role, u.display_name
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ?`,
  )
    .bind(payload.sid, Math.floor(now / 1000))
    .first<{
      session_id: string;
      user_id: string;
      org_id: string;
      role: Role;
      display_name: string;
    }>();
  if (!row) return null;
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    orgId: row.org_id,
    role: row.role,
    displayName: row.display_name,
  };
}

export async function revokeSession(env: Env, sessionId: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  )
    .bind(sessionId)
    .run();
}
