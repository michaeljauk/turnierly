import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { randomId } from "../auth/crypto";
import { readSession, recordSessionSocket, SESSION_COOKIE } from "../auth/session";
import { type AppEnv, jsonError, readJson, room, roomResponse, upgradeToRoom } from "../http";
import { createInvite } from "./auth";

/** Organiser API. Every route needs a session; tournaments are scoped to the user's org. */
export const admin = new Hono<AppEnv>();

admin.use("*", async (c, next) => {
  // Also the 401 must not be cached.
  c.header("Cache-Control", "no-store");
  const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (!user) return jsonError(c, 401, "signedOut", "sign in first");
  c.set("user", user);
  return next();
});

const inviteBody = z.object({ role: z.enum(["admin", "organiser"]) });

admin.post("/invites", async (c) => {
  const user = c.get("user");
  if (user.role !== "admin") return jsonError(c, 403, "forbidden", "only admins invite");
  const body = inviteBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  return c.json(await createInvite(c.env, user, body.data.role));
});

const unlinkBody = z.object({ id: z.string().min(1).max(64) });

/**
 * Removes a linked OIDC account of the signed-in user. A user keeps at least one way to sign in:
 * the delete runs only while a passkey or another linked account remains. One statement, so two
 * parallel removals cannot both pass the check.
 */
admin.post("/account/oidc/unlink", async (c) => {
  const user = c.get("user");
  const body = unlinkBody.safeParse(await readJson(c));
  if (!body.success) return jsonError(c, 400, "badRequest", z.prettifyError(body.error));
  const removed = await c.env.DB.prepare(
    `DELETE FROM oidc_identities WHERE id = ? AND user_id = ?
       AND (SELECT COUNT(*) FROM passkey_credentials WHERE user_id = ?)
         + (SELECT COUNT(*) FROM oidc_identities WHERE user_id = ?) > 1`,
  )
    .bind(body.data.id, user.userId, user.userId, user.userId)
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

admin.get("/tournaments", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT slug, name, starts_on AS date, venue, visibility FROM tournaments
     WHERE org_id = ? ORDER BY starts_on DESC, slug`,
  )
    .bind(c.get("user").orgId)
    .all();
  return c.json({ tournaments: rows.results });
});

admin.post("/tournaments", async (c) => {
  const body = await readJson(c);
  if (typeof body !== "object" || body === null) {
    return jsonError(c, 400, "badRequest", "expected a JSON object");
  }
  const user = c.get("user");
  const tournamentId = randomId();
  // The room validates the input and writes the registry row; it refuses a taken slug.
  const result = await room(c.env, tournamentId).create(
    { kind: "admin", userId: user.userId },
    { ...body, tournamentId, orgId: user.orgId },
  );
  return roomResponse(result);
});

/** Resolves `:slug` to a tournament of the user's org. Other orgs' tournaments do not exist. */
admin.use("/tournaments/:slug/*", async (c, next) => {
  const row = await c.env.DB.prepare("SELECT id FROM tournaments WHERE slug = ? AND org_id = ?")
    .bind(c.req.param("slug"), c.get("user").orgId)
    .first<{ id: string }>();
  if (!row) return jsonError(c, 404, "notFound", "no such tournament");
  c.set("tournamentId", row.id);
  return next();
});

admin.get("/tournaments/:slug/state", async (c) =>
  roomResponse(await room(c.env, c.get("tournamentId")).adminSnapshot()),
);

admin.post("/tournaments/:slug/commands", async (c) => {
  const body = await readJson(c);
  if (body === undefined) return jsonError(c, 400, "badRequest", "the body is not JSON");
  const result = await room(c.env, c.get("tournamentId")).command(
    { kind: "admin", userId: c.get("user").userId },
    body,
  );
  return roomResponse(result);
});

admin.get("/tournaments/:slug/audit", async (c) => {
  const before = Number(c.req.query("before"));
  const limit = Number(c.req.query("limit"));
  const result = await room(c.env, c.get("tournamentId")).audit({
    ...(Number.isInteger(before) && before > 0 ? { before } : {}),
    ...(Number.isInteger(limit) && limit > 0 ? { limit } : {}),
  });
  return roomResponse(result);
});

/**
 * Organiser socket. The room closes it at logout (through `session_sockets`) and at the end of
 * the session at the latest.
 */
admin.get("/tournaments/:slug/ws", async (c) => {
  const user = c.get("user");
  const tournamentId = c.get("tournamentId");
  // Recorded first, so a logout during the upgrade still finds this room.
  await recordSessionSocket(c.env, user, tournamentId);
  return upgradeToRoom(c, tournamentId, {
    role: "admin",
    sessionId: user.sessionId,
    expiresAt: user.expiresAt,
  });
});
