import { Hono } from "hono";
import { sha256Hex } from "../auth/crypto";
import { type AppEnv, jsonError, readJson, room, roomResponse, upgradeToRoom } from "../http";

/**
 * Helper links: `/h/<token>` grants result entry for one tournament, without an account. The
 * token is 128 random bits; D1 stores only its SHA-256 hash. A revoked or unknown link gets the
 * same 404. The room checks the link a second time and allows only result commands.
 */
export const helper = new Hono<AppEnv>();

const TOKEN = /^[A-Za-z0-9_-]{22}$/;

helper.use("/:token/*", async (c, next) => {
  const token = c.req.param("token");
  if (!TOKEN.test(token)) return jsonError(c, 404, "linkInvalid", "this helper link does not work");
  const link = await c.env.DB.prepare(
    "SELECT id, tournament_id FROM helper_links WHERE token_hash = ? AND revoked_at IS NULL",
  )
    .bind(await sha256Hex(token))
    .first<{ id: string; tournament_id: string }>();
  if (!link) return jsonError(c, 404, "linkInvalid", "this helper link does not work");
  c.set("tournamentId", link.tournament_id);
  c.set("helperLinkId", link.id);
  c.header("Cache-Control", "no-store");
  return next();
});

/**
 * The link's helper snapshot: the public snapshot plus the client ids of the link's newest stored
 * entries (`storedClientIds`), also while the tournament is a draft.
 */
helper.get("/:token/state", async (c) =>
  roomResponse(await room(c.env, c.get("tournamentId")).helperSnapshot(c.get("helperLinkId"))),
);

helper.post("/:token/commands", async (c) => {
  const body = await readJson(c);
  if (body === undefined) return jsonError(c, 400, "badRequest", "the body is not JSON");
  const result = await room(c.env, c.get("tournamentId")).command(
    { kind: "helper", linkId: c.get("helperLinkId") },
    body,
  );
  return roomResponse(result);
});

helper.get("/:token/ws", (c) =>
  upgradeToRoom(c, c.get("tournamentId"), { role: "helper", linkId: c.get("helperLinkId") }),
);
