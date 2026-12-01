import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { z } from "zod";
import { randomId, randomToken, sameSecret, sha256Hex } from "../auth/crypto";
import { groupGoverned, inviteNeedsOidc } from "../auth/oidc";
import {
  createSession,
  readSession,
  revokeSession,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  type SessionUser,
} from "../auth/session";
import {
  finishLogin,
  finishRegistration,
  relyingParty,
  startLogin,
  startRegistration,
} from "../auth/webauthn";
import { type AppEnv, jsonError, readJson } from "../http";

/**
 * Organiser access: first-admin setup, passkey login, logout and invites. Helpers have no
 * account; they use helper links (see routes/helper.ts).
 */
export const auth = new Hono<AppEnv>();

const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;

const displayName = z.string().trim().min(1).max(80);
// The browser's credential JSON. SimpleWebAuthn checks its content.
const credentialJson = z.looseObject({ id: z.string().min(1).max(1024), type: z.string() });

/**
 * Starts a session. A session the browser still holds ends first: one browser, one session,
 * and a fixated or shared older cookie stops working. `authAt` is the time of the real
 * authentication behind the sign-in (unix seconds), or null if the caller has no proof of one.
 */
export async function signIn(
  c: Context<AppEnv>,
  userId: string,
  authAt: number | null,
): Promise<void> {
  const previous = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (previous) await revokeSession(c.env, previous.sessionId);
  const session = await createSession(c.env, userId, authAt);
  setCookie(c, SESSION_COOKIE, session.cookie, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    maxAge: SESSION_TTL_SECONDS,
  });
}

/** Now in unix seconds: the authentication time of a verified passkey ceremony. */
const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** Setup is open while SETUP_TOKEN is set and no first admin exists. */
async function setupOpen(env: Env): Promise<boolean> {
  if (!env.SETUP_TOKEN) return false;
  const done = await env.DB.prepare("SELECT 1 AS done FROM setup WHERE id = 1").first();
  return done === null;
}

/** Checks the setup token in constant time. */
async function setupTokenValid(env: Env, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !env.SETUP_TOKEN) return false;
  return sameSecret(token, env.SETUP_TOKEN);
}

auth.get("/setup", async (c) => c.json({ open: await setupOpen(c.env) }));

const setupOptionsBody = z.object({ token: z.string().max(512), displayName });

auth.post("/setup/options", async (c) => {
  const body = setupOptionsBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  // One answer for a closed setup and a wrong token, so the route reveals nothing.
  if (!(await setupOpen(c.env)) || !(await setupTokenValid(c.env, body.data.token))) {
    return jsonError(c, 403, "setupClosed", "setup is closed or the token is wrong");
  }
  const user = { id: randomId(), displayName: body.data.displayName };
  const started = await startRegistration(c.env, relyingParty(c.env, c.req.raw), "setup", user);
  return c.json(started);
});

const setupVerifyBody = z.object({
  token: z.string().max(512),
  challengeId: z.string().min(1).max(64),
  orgName: z.string().trim().min(1).max(120),
  response: credentialJson,
});

auth.post("/setup/verify", async (c) => {
  const body = setupVerifyBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  if (!(await setupOpen(c.env)) || !(await setupTokenValid(c.env, body.data.token))) {
    return jsonError(c, 403, "setupClosed", "setup is closed or the token is wrong");
  }
  const credential = await finishRegistration(
    c.env,
    relyingParty(c.env, c.req.raw),
    "setup",
    body.data.challengeId,
    body.data.response as never,
  );
  if (!credential) return jsonError(c, 400, "passkeyRejected", "the passkey did not verify");
  const orgId = randomId();
  const db = c.env.DB;
  try {
    // One transaction. A second setup fails on the primary key of the setup row and rolls back
    // the whole batch, also when two visitors finish at the same moment.
    await db.batch([
      db.prepare("INSERT INTO orgs (id, name) VALUES (?, ?)").bind(orgId, body.data.orgName),
      db
        .prepare("INSERT INTO users (id, org_id, display_name, role) VALUES (?, ?, ?, 'admin')")
        .bind(credential.userId, orgId, credential.displayName),
      db
        .prepare(
          "INSERT INTO setup (id, completed_at, user_id) VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)",
        )
        .bind(credential.userId),
      db
        .prepare(
          `INSERT INTO passkey_credentials (id, user_id, public_key, counter, transports)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(
          credential.credentialId,
          credential.userId,
          credential.publicKey,
          credential.counter,
          credential.transports,
        ),
    ]);
  } catch {
    return jsonError(c, 409, "setupClosed", "setup is already done");
  }
  await signIn(c, credential.userId, nowSeconds());
  return c.json({ ok: true, userId: credential.userId, orgId });
});

auth.post("/auth/login/options", async (c) => {
  const started = await startLogin(c.env, relyingParty(c.env, c.req.raw));
  return c.json(started);
});

const loginVerifyBody = z.object({
  challengeId: z.string().min(1).max(64),
  response: credentialJson,
});

auth.post("/auth/login/verify", async (c) => {
  const body = loginVerifyBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const userId = await finishLogin(
    c.env,
    relyingParty(c.env, c.req.raw),
    body.data.challengeId,
    body.data.response as never,
  );
  if (!userId) return jsonError(c, 401, "loginFailed", "the passkey did not verify");
  // While the group gate is on, the provider's group check decides an organiser's access.
  if (await groupGoverned(c.env, userId)) {
    return jsonError(c, 403, "organisationSignInOnly", "sign in with the organisation account");
  }
  await signIn(c, userId, nowSeconds());
  return c.json({ ok: true, userId });
});

auth.post("/auth/logout", async (c) => {
  const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (user) await revokeSession(c.env, user.sessionId);
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

auth.get("/auth/me", async (c) => {
  const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (!user) return jsonError(c, 401, "signedOut", "not signed in");
  return c.json({
    userId: user.userId,
    orgId: user.orgId,
    role: user.role,
    displayName: user.displayName,
  });
});

/** Valid invite by token: not used, not expired. */
export async function findInvite(
  env: Env,
  token: string,
): Promise<{ id: string; org_id: string; role: SessionUser["role"] } | null> {
  return env.DB.prepare(
    `SELECT id, org_id, role FROM invites
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
  )
    .bind(await sha256Hex(token), Math.floor(Date.now() / 1000))
    .first();
}

const inviteOptionsBody = z.object({ token: z.string().min(1).max(64), displayName });

/** The refusal of a passkey for an invite that only the organisation sign-in accepts. */
const inviteNeedsOrganisation = (c: Context<AppEnv>): Response =>
  jsonError(c, 403, "inviteNeedsOrganisation", "accept this invite with the organisation sign-in");

auth.post("/invites/options", async (c) => {
  const body = inviteOptionsBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const invite = await findInvite(c.env, body.data.token);
  if (!invite) {
    return jsonError(c, 404, "inviteInvalid", "the invite is used, expired or unknown");
  }
  if (inviteNeedsOidc(c.env, invite.role)) return inviteNeedsOrganisation(c);
  const user = { id: randomId(), displayName: body.data.displayName };
  return c.json(await startRegistration(c.env, relyingParty(c.env, c.req.raw), "invite", user));
});

const inviteVerifyBody = z.object({
  token: z.string().min(1).max(64),
  challengeId: z.string().min(1).max(64),
  response: credentialJson,
});

auth.post("/invites/verify", async (c) => {
  const body = inviteVerifyBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const open = await findInvite(c.env, body.data.token);
  if (!open) {
    return jsonError(c, 404, "inviteInvalid", "the invite is used, expired or unknown");
  }
  // Again here: the group setting may have changed after the options were sent.
  if (inviteNeedsOidc(c.env, open.role)) return inviteNeedsOrganisation(c);
  const credential = await finishRegistration(
    c.env,
    relyingParty(c.env, c.req.raw),
    "invite",
    body.data.challengeId,
    body.data.response as never,
  );
  if (!credential) return jsonError(c, 400, "passkeyRejected", "the passkey did not verify");
  const db = c.env.DB;
  const tokenHash = await sha256Hex(body.data.token);
  const now = Math.floor(Date.now() / 1000);
  // One transaction: the user, the passkey and the use of the invite. Each statement depends on
  // the invite still being open, so two visitors cannot both use it, and a failed insert (for
  // example a passkey that exists) rolls back and leaves the invite open.
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, org_id, display_name, role)
           SELECT ?, org_id, ?, role FROM invites
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .bind(credential.userId, credential.displayName, tokenHash, now),
      db
        .prepare(
          `INSERT INTO passkey_credentials (id, user_id, public_key, counter, transports)
           SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
        )
        .bind(
          credential.credentialId,
          credential.userId,
          credential.publicKey,
          credential.counter,
          credential.transports,
          credential.userId,
        ),
      db
        .prepare(
          `UPDATE invites SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), used_by = ?
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
           RETURNING org_id`,
        )
        .bind(credential.userId, tokenHash, now),
    ]);
  } catch {
    if (!(await findInvite(c.env, body.data.token))) {
      return jsonError(c, 404, "inviteInvalid", "the invite is used, expired or unknown");
    }
    return jsonError(c, 409, "passkeyExists", "this passkey is registered already");
  }
  const invite = (results[2]?.results as { org_id: string }[] | undefined)?.[0];
  if (!invite || results[0]?.meta.changes !== 1) {
    return jsonError(c, 404, "inviteInvalid", "the invite is used, expired or unknown");
  }
  await signIn(c, credential.userId, nowSeconds());
  return c.json({ ok: true, userId: credential.userId, orgId: invite.org_id });
});

/** Creates an invite. Admins only. The token is shown once. */
export async function createInvite(
  env: Env,
  user: SessionUser,
  role: SessionUser["role"],
): Promise<{ inviteId: string; token: string; expiresAt: number }> {
  const token = randomToken();
  const inviteId = randomId();
  const expiresAt = Math.floor(Date.now() / 1000) + INVITE_TTL_SECONDS;
  await env.DB.prepare(
    `INSERT INTO invites (id, org_id, token_hash, role, created_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(inviteId, user.orgId, await sha256Hex(token), role, user.userId, expiresAt)
    .run();
  return { inviteId, token, expiresAt };
}
