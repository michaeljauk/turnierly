import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SessionUser } from "./auth/session";
import type { RoomResponse } from "./tournament-room";

export interface AppEnv {
  Bindings: Env;
  Variables: { user: SessionUser; tournamentId: string; helperLinkId: string };
}

export const MAX_BODY_BYTES = 64 * 1024;

const JSON_TYPE = "application/json; charset=utf-8";

export const jsonError = (
  c: Context<AppEnv>,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 500,
  code: string,
  message: string,
): Response => c.json({ ok: false, code, message }, status);

/** Passes a room answer on without parsing it: the Worker stays far below 10 ms CPU. */
export function roomResponse(r: RoomResponse, headers: Record<string, string> = {}): Response {
  return new Response(r.status === 304 ? null : r.body, {
    status: r.status,
    headers: { "content-type": JSON_TYPE, ...headers },
  });
}

/** Headers for every response. Helper tokens sit in URLs, so no referrer leaves the site. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");
};

/** Refuses request bodies over 64 KB, also when the length header is missing or wrong. */
export const limitBody: MiddlewareHandler<AppEnv> = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) =>
    c.json({ ok: false, code: "bodyTooLarge", message: "the body is over 64 KB" }, 413),
});

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The origins of this deployment: the request's own and the one in PUBLIC_URL. */
function allowedOrigins(request: Request, publicUrl: string | undefined): string[] {
  const allowed = [new URL(request.url).origin];
  const configured = publicUrl?.trim();
  if (configured) {
    try {
      allowed.push(new URL(configured).origin);
    } catch {
      // A malformed PUBLIC_URL admits no further origin.
    }
  }
  return allowed;
}

/**
 * True if a browser sent the request from this deployment's own pages: `Sec-Fetch-Site` is
 * "same-origin" or "none", or else `Origin` is one of ours. Without both headers the request
 * does not come from another site's page (every current browser sends one of them cross-site).
 */
export function sameOriginRequest(request: Request, publicUrl: string | undefined): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  return allowedOrigins(request, publicUrl).includes(origin);
}

/**
 * CSRF protection for every state-changing request: it must come from our own origin and carry
 * a JSON body. A cross-site HTML form can send neither, and a cross-site script cannot send
 * JSON without a CORS preflight, which this Worker never grants.
 */
export const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();
  if (!sameOriginRequest(c.req.raw, c.env.PUBLIC_URL)) {
    return jsonError(c, 403, "crossSite", "cross-site requests are not allowed");
  }
  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    return jsonError(c, 415, "jsonOnly", "send the body as application/json");
  }
  return next();
};

/** The JSON body, or undefined when it does not parse. */
export async function readJson(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json<unknown>();
  } catch {
    return undefined;
  }
}

/** The room of a tournament. One Durable Object per tournament id. */
export function room(
  env: Env,
  tournamentId: string,
): DurableObjectStub<import("./tournament-room").TournamentRoom> {
  return env.TOURNAMENT.get(env.TOURNAMENT.idFromName(tournamentId));
}

/** Forwards a WebSocket upgrade to the room with the role the Worker decided. */
export function upgradeToRoom(
  c: Context<AppEnv>,
  tournamentId: string,
  role: "public" | "admin",
): Promise<Response> | Response {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    return jsonError(c, 400, "expectedWebSocket", "expected a websocket upgrade");
  }
  return room(c.env, tournamentId).fetch("https://room/ws", {
    headers: { Upgrade: "websocket", "x-turnierly-role": role },
  });
}
