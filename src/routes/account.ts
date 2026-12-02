import { type Context, Hono } from "hono";
import { z } from "zod";
import { randomId } from "../auth/crypto";
import { groupGoverned, oidcConfig } from "../auth/oidc";
import { recentSignIn } from "../auth/session";
import { finishAddPasskey, relyingParty, startAddPasskey } from "../auth/webauthn";
import { type AppEnv, jsonError, readJson } from "../http";

/**
 * The signed-in user's sign-in methods. Mounted under `/api/v1/admin/account`, behind the
 * session check of the organiser API and the CSRF guard of the app.
 *
 * Linking an account and adding a passkey need a recent sign-in (`recentSignIn`). The OIDC routes
 * answer 404 while OIDC is not set up and then never touch the OIDC tables. A user whom the group
 * gate governs (`groupGoverned`) adds no passkey: it would bypass the group check.
 */
export const account = new Hono<AppEnv>();

const idBody = z.object({ id: z.string().min(1).max(64) });

/** SQL that counts a user's linked accounts of the configured issuer: the ones that still work. */
const ACTIVE_IDENTITIES = `(SELECT COUNT(*) FROM oidc_identities
  WHERE user_id = ?1 AND rtrim(issuer, '/') = ?2 AND id <> ?3)`;

/**
 * Removes a linked OIDC account. A user keeps at least one way to sign in that works now: a
 * passkey or a linked account of the configured issuer. For a user whom the group gate governs,
 * passkeys do not sign in, so they do not count: removing the last account would also free the
 * user from the group check. One statement, so two parallel removals cannot both pass the check.
 */
account.post("/oidc/unlink", async (c) => {
  const config = oidcConfig(c.env);
  if (!config) return jsonError(c, 404, "notFound", "sign-in with an organisation is off");
  const user = c.get("user");
  // Removing a sign-in method is the counterpart of adding one: it needs a recent sign-in too.
  if (!recentSignIn(user)) return jsonError(c, 403, "reauthRequired", "sign in again first");
  const body = idBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const passkeysWork = (await groupGoverned(c.env, user.userId)) ? 0 : 1;
  const removed = await c.env.DB.prepare(
    `DELETE FROM oidc_identities WHERE id = ?3 AND user_id = ?1
       AND ?4 * (SELECT COUNT(*) FROM passkey_credentials WHERE user_id = ?1)
         + ${ACTIVE_IDENTITIES} >= 1`,
  )
    .bind(user.userId, config.issuer, body.data.id, passkeysWork)
    .run();
  if (removed.meta.changes === 1) return c.json({ ok: true });
  const exists = await c.env.DB.prepare(
    "SELECT 1 AS found FROM oidc_identities WHERE id = ? AND user_id = ?",
  )
    .bind(body.data.id, user.userId)
    .first();
  if (exists) return jsonError(c, 409, "lastSignInMethod", "the last sign-in method stays");
  return jsonError(c, 404, "notFound", "no such linked account");
});

/**
 * Confirms a pending link from the confirmation page. The pending row is single use and belongs
 * to the session whose OIDC callback stored it.
 */
account.post("/oidc/confirm", async (c) => {
  if (!oidcConfig(c.env))
    return jsonError(c, 404, "notFound", "sign-in with an organisation is off");
  const user = c.get("user");
  // The pending link can be up to 15 minutes old: the sign-in must still be recent at confirm.
  if (!recentSignIn(user)) return jsonError(c, 403, "reauthRequired", "sign in again first");
  const body = idBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const pending = await c.env.DB.prepare(
    `DELETE FROM oidc_pending_links
     WHERE id = ? AND session_id = ? AND user_id = ? AND expires_at > ?
     RETURNING issuer, subject, email`,
  )
    .bind(body.data.id, user.sessionId, user.userId, Math.floor(Date.now() / 1000))
    .first<{ issuer: string; subject: string; email: string | null }>();
  if (!pending) return jsonError(c, 404, "pendingLinkInvalid", "the link expired or is unknown");
  try {
    await c.env.DB.prepare(
      "INSERT INTO oidc_identities (id, issuer, subject, user_id, email) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(randomId(), pending.issuer, pending.subject, user.userId, pending.email)
      .run();
  } catch (error) {
    if (!String(error).includes("UNIQUE")) throw error;
    return jsonError(c, 409, "identityLinked", "the account is linked already");
  }
  return c.json({ ok: true });
});

/** The refusal for a user whom the group gate governs. */
const passkeysOff = (c: Context<AppEnv>): Response =>
  jsonError(c, 403, "organisationSignInOnly", "this account signs in with the organisation only");

account.post("/passkey/options", async (c) => {
  const user = c.get("user");
  if (!recentSignIn(user)) {
    return jsonError(c, 403, "reauthRequired", "sign in again to add a passkey");
  }
  if (await groupGoverned(c.env, user.userId)) return passkeysOff(c);
  return c.json(await startAddPasskey(c.env, relyingParty(c.env, c.req.raw), user));
});

const passkeyVerifyBody = z.object({
  challengeId: z.string().min(1).max(64),
  response: z.looseObject({ id: z.string().min(1).max(1024), type: z.string() }),
});

account.post("/passkey/verify", async (c) => {
  const user = c.get("user");
  if (!recentSignIn(user)) {
    return jsonError(c, 403, "reauthRequired", "sign in again to add a passkey");
  }
  const body = passkeyVerifyBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  // Again here: the user may have linked an account after the options were sent.
  if (await groupGoverned(c.env, user.userId)) return passkeysOff(c);
  const credential = await finishAddPasskey(
    c.env,
    relyingParty(c.env, c.req.raw),
    user,
    body.data.challengeId,
    body.data.response as never,
  );
  if (!credential) return jsonError(c, 400, "passkeyRejected", "the passkey did not verify");
  try {
    await c.env.DB.prepare(
      `INSERT INTO passkey_credentials (id, user_id, public_key, counter, transports)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(
        credential.credentialId,
        credential.userId,
        credential.publicKey,
        credential.counter,
        credential.transports,
      )
      .run();
  } catch (error) {
    if (!String(error).includes("UNIQUE")) throw error;
    return jsonError(c, 409, "passkeyExists", "this passkey is registered already");
  }
  return c.json({ ok: true });
});
