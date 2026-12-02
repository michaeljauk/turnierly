import { env, exports } from "cloudflare:workers";
import { randomId } from "../../src/auth/crypto";
import { createSession, type Role, SESSION_COOKIE } from "../../src/auth/session";

/** PUBLIC_URL in vitest.config.ts. Requests go to this origin. */
export const ORIGIN = "https://turnierwand.example";

export interface CallInit {
  method?: string;
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
}

/** A request through the whole Worker: middleware, routes, D1 and the room. */
export function call(path: string, init: CallInit = {}): Promise<Response> {
  const headers: Record<string, string> = { ...init.headers };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.body !== undefined) headers["content-type"] ??= "application/json";
  return exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      ...(init.body === undefined
        ? {}
        : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
    }),
  );
}

export async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Creates an org (unless given) and a user with a session, as a passkey login would. */
export async function signInAs(
  role: Role = "admin",
  orgId?: string,
): Promise<{ cookie: string; userId: string; orgId: string }> {
  const org = orgId ?? randomId();
  if (!orgId) {
    await env.DB.prepare("INSERT INTO orgs (id, name) VALUES (?, ?)").bind(org, "FC Example").run();
  }
  const userId = randomId();
  await env.DB.prepare("INSERT INTO users (id, org_id, display_name, role) VALUES (?, ?, ?, ?)")
    .bind(userId, org, `Organiser ${userId.slice(0, 4)}`, role)
    .run();
  // As after a passkey login: the session proves a real authentication now.
  const session = await createSession(env, userId, Math.floor(Date.now() / 1000));
  return { cookie: `${SESSION_COOKIE}=${session.cookie}`, userId, orgId: org };
}

export const baseSettings = {
  points: { win: 3, draw: 1, loss: 0 },
  tiebreakOrder: ["points", "goalDifference", "goalsFor", "headToHead", "lots"],
  timezone: "Europe/Vienna",
  startAt: "2027-01-09T09:00",
};

/**
 * The token of a helper link, read from the share addresses like an organiser would: a rotate
 * answer carries the link id only.
 */
export async function helperTokenOf(cookie: string, slug: string, linkId: string): Promise<string> {
  const res = await call(`/api/v1/admin/tournaments/${slug}/share`, { cookie });
  if (res.status !== 200) throw new Error(`share failed: ${res.status} ${await res.text()}`);
  const { helpers } = await json<{ helpers: { linkId: string; url: string | null }[] }>(res);
  const url = helpers.find((h) => h.linkId === linkId)?.url;
  if (!url) throw new Error(`no address for link ${linkId}`);
  return new URL(url).pathname.split("/").pop() as string;
}

/** Creates a tournament and returns its version after creation. */
export async function createTournament(cookie: string, slug: string): Promise<number> {
  const res = await call("/api/v1/admin/tournaments", {
    cookie,
    body: { slug, name: `FC Example Cup ${slug}`, date: "2027-01-09", settings: baseSettings },
  });
  if (res.status !== 200) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  return (await json<{ version: number }>(res)).version;
}

export async function command(
  cookie: string,
  slug: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return call(`/api/v1/admin/tournaments/${slug}/commands`, { cookie, body });
}

export interface CupTeam {
  id: string;
  name: string;
}

const CUP_TEAMS: CupTeam[] = ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => ({
  id,
  name: `FC ${id}`,
}));

/**
 * A small cup: two groups of three, a semifinal bracket with third place. `teams` are six
 * teams, the first three play group A. Returns the version after the last command and the
 * helper token.
 */
export async function setUpCup(
  cookie: string,
  slug: string,
  { teams = CUP_TEAMS }: { teams?: CupTeam[] } = {},
): Promise<{ version: number; token: string; linkId: string }> {
  let version = await createTournament(cookie, slug);
  const send = async (cmd: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
    const body = await json<{ version: number; data: Record<string, unknown> }>(res);
    if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
    version = body.version;
    return body.data ?? {};
  };
  await send({ type: "setTeams", teams });
  await send({
    type: "setStages",
    stages: [
      { id: "groups", kind: "group", order: 1, matchMinutes: 12, pauseMinutes: 2, fields: 2 },
      { id: "finals", kind: "bracket", order: 2, matchMinutes: 12, pauseMinutes: 5, fields: 1 },
    ],
  });
  await send({
    type: "setGroups",
    stageId: "groups",
    groups: [
      {
        id: "A",
        stageId: "groups",
        name: "Gruppe A",
        entrants: teams.slice(0, 3).map((t) => ({ kind: "team", teamId: t.id })),
      },
      {
        id: "B",
        stageId: "groups",
        name: "Gruppe B",
        entrants: teams.slice(3, 6).map((t) => ({ kind: "team", teamId: t.id })),
      },
    ],
  });
  await send({ type: "generateGroupSchedule", stageId: "groups" });
  await send({
    type: "addBracket",
    stageId: "finals",
    bracket: { kind: "semifinal", groupIds: ["A", "B"], thirdPlace: true },
  });
  const link = await send({ type: "rotateHelperLink", label: "Feld 1" });
  const linkId = String(link.linkId);
  return { version, token: await helperTokenOf(cookie, slug, linkId), linkId };
}
