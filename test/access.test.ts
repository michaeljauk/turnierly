import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../src/auth/session";
import { call, command, createTournament, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";
import { type Algorithm, SoftAuthenticator } from "./helpers/passkey";

const SETUP_TOKEN = "test-setup-token";

interface Options {
  challengeId: string;
  options: { challenge: string; rp: { id: string }; user: { id: string }; rpId?: string };
}

/** The session cookie from a Set-Cookie header, as a Cookie header value. */
function sessionFrom(res: Response): string {
  const header = res.headers.get("set-cookie") ?? "";
  const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(header);
  if (!match) throw new Error(`no session cookie in ${header}`);
  return `${SESSION_COOKIE}=${match[1]}`;
}

const countUsers = async (): Promise<number> =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? 0;

/** Tests in a file share D1. Each setup test starts as a fresh deployment would. */
const reopenSetup = async (): Promise<void> => {
  await env.DB.prepare("DELETE FROM setup").run();
};

async function runSetup(authenticator: SoftAuthenticator, token = SETUP_TOKEN) {
  const start = await call("/api/v1/setup/options", {
    body: { token, displayName: "Erste Admin" },
  });
  if (start.status !== 200) return { start, finish: undefined };
  const { challengeId, options } = await json<Options>(start);
  const response = await authenticator.register(options, ORIGIN);
  const finish = await call("/api/v1/setup/verify", {
    body: { token, challengeId, orgName: "FC Example", response },
  });
  return { start, finish };
}

async function login(authenticator: SoftAuthenticator, origin = ORIGIN) {
  const start = await json<Options>(await call("/api/v1/auth/login/options", { body: {} }));
  const response = await authenticator.login(start.options, origin);
  return call("/api/v1/auth/login/verify", {
    body: { challengeId: start.challengeId, response },
  });
}

describe("first admin setup", () => {
  beforeEach(reopenSetup);

  it("registers the first passkey with the setup token, then closes", async () => {
    expect(await json(await call("/api/v1/setup"))).toEqual({ open: true });
    const usersBefore = await countUsers();

    const wrong = await runSetup(await SoftAuthenticator.create(), "wrong-token");
    expect(wrong.start.status).toBe(403);

    const first = await SoftAuthenticator.create("ES256");
    const { finish } = await runSetup(first);
    expect(finish?.status).toBe(200);
    const cookie = sessionFrom(finish as Response);
    const me = await json(await call("/api/v1/auth/me", { cookie }));
    expect(me).toMatchObject({ role: "admin", displayName: "Erste Admin" });

    expect(await json(await call("/api/v1/setup"))).toEqual({ open: false });
    const second = await runSetup(await SoftAuthenticator.create());
    expect(second.start.status).toBe(403);
    expect((await json(second.start)).code).toBe("setupClosed");
    expect(await countUsers()).toBe(usersBefore + 1);
  });

  it("lets only one of two parallel setups through", async () => {
    const usersBefore = await countUsers();
    const a = await SoftAuthenticator.create();
    const b = await SoftAuthenticator.create();
    const startA = await json<Options>(
      await call("/api/v1/setup/options", { body: { token: SETUP_TOKEN, displayName: "A" } }),
    );
    const startB = await json<Options>(
      await call("/api/v1/setup/options", { body: { token: SETUP_TOKEN, displayName: "B" } }),
    );
    const [ra, rb] = await Promise.all([
      a.register(startA.options, ORIGIN),
      b.register(startB.options, ORIGIN),
    ]);
    const results = await Promise.all([
      call("/api/v1/setup/verify", {
        body: {
          token: SETUP_TOKEN,
          challengeId: startA.challengeId,
          orgName: "FC A",
          response: ra,
        },
      }),
      call("/api/v1/setup/verify", {
        body: {
          token: SETUP_TOKEN,
          challengeId: startB.challengeId,
          orgName: "FC B",
          response: rb,
        },
      }),
    ]);
    const statuses = results.map((r) => r.status).sort((x, y) => x - y);
    // The loser sees the closed setup (403) or loses the insert race (409).
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    expect(await countUsers()).toBe(usersBefore + 1);
  });

  it("is closed while SETUP_TOKEN is unset", async () => {
    const saved = env.SETUP_TOKEN;
    try {
      Object.assign(env, { SETUP_TOKEN: undefined });
      expect(await json(await call("/api/v1/setup"))).toEqual({ open: false });
      const { start } = await runSetup(await SoftAuthenticator.create(), "");
      expect(start.status).toBe(403);
    } finally {
      Object.assign(env, { SETUP_TOKEN: saved });
    }
  });
});

describe("passkey origin", () => {
  const HALL = "https://hall.example";
  beforeEach(reopenSetup);

  /** Runs the setup ceremony on a request that reaches the Worker at HALL, signed for `signedFor`. */
  async function setupOnHall(signedFor: string) {
    const body = { token: SETUP_TOKEN, displayName: "Erste Admin" };
    const start = await json<Options>(await call("/api/v1/setup/options", { host: HALL, body }));
    const response = await (await SoftAuthenticator.create()).register(start.options, signedFor);
    const finish = await call("/api/v1/setup/verify", {
      host: HALL,
      body: { ...body, challengeId: start.challengeId, orgName: "FC Example", response },
    });
    return { rpId: start.options.rp.id, finish };
  }

  it("binds a passkey to PUBLIC_URL, not to the host the request arrives at", async () => {
    const own = await setupOnHall(ORIGIN);
    expect(own.rpId).toBe(new URL(ORIGIN).hostname);
    expect(own.finish.status).toBe(200);

    await reopenSetup();
    const foreign = await setupOnHall(HALL);
    expect(foreign.finish.status).toBe(400);
    expect(await json(foreign.finish)).toMatchObject({ code: "passkeyRejected" });
  });

  /** Signs in on a request that reaches the Worker at HALL, signed for `signedFor`. */
  async function loginOnHall(authenticator: SoftAuthenticator, signedFor: string) {
    const start = await json<Options>(
      await call("/api/v1/auth/login/options", { host: HALL, body: {} }),
    );
    const response = await authenticator.login(start.options, signedFor);
    const finish = await call("/api/v1/auth/login/verify", {
      host: HALL,
      body: { challengeId: start.challengeId, response },
    });
    return { rpId: start.options.rpId, finish };
  }

  it("signs in with the origin of PUBLIC_URL, not with the host the request arrives at", async () => {
    const authenticator = await SoftAuthenticator.create();
    await runSetup(authenticator);

    const own = await loginOnHall(authenticator, ORIGIN);
    expect(own.rpId).toBe(new URL(ORIGIN).hostname);
    expect(own.finish.status).toBe(200);

    const foreign = await loginOnHall(authenticator, HALL);
    expect(foreign.finish.status).toBe(401);
    expect(await json(foreign.finish)).toMatchObject({ code: "loginFailed" });
  });
});

describe("passkey login", () => {
  beforeEach(reopenSetup);

  for (const alg of ["ES256", "RS256"] as Algorithm[]) {
    it(`signs in with an ${alg} passkey and rejects a replayed or foreign assertion`, async () => {
      // The first admin uses ES256; an invited organiser may use either.
      const admin = await SoftAuthenticator.create("ES256");
      const { finish } = await runSetup(admin);
      const adminCookie = sessionFrom(finish as Response);
      const invite = await json<{ token: string }>(
        await call("/api/v1/admin/invites", { cookie: adminCookie, body: { role: "organiser" } }),
      );
      const authenticator = await SoftAuthenticator.create(alg);
      const start = await json<Options>(
        await call("/api/v1/invites/options", {
          body: { token: invite.token, displayName: "Zweite" },
        }),
      );
      const registered = await call("/api/v1/invites/verify", {
        body: {
          token: invite.token,
          challengeId: start.challengeId,
          response: await authenticator.register(start.options, ORIGIN),
        },
      });
      expect(registered.status).toBe(200);

      const ok = await login(authenticator);
      expect(ok.status).toBe(200);
      const me = await json(await call("/api/v1/auth/me", { cookie: sessionFrom(ok) }));
      expect(me).toMatchObject({ role: "organiser", displayName: "Zweite" });

      // The same challenge cannot be used twice.
      const options = await json<Options>(await call("/api/v1/auth/login/options", { body: {} }));
      const response = await authenticator.login(options.options, ORIGIN);
      const once = await call("/api/v1/auth/login/verify", {
        body: { challengeId: options.challengeId, response },
      });
      expect(once.status).toBe(200);
      const replay = await call("/api/v1/auth/login/verify", {
        body: { challengeId: options.challengeId, response },
      });
      expect(replay.status).toBe(401);

      // An assertion made for another site does not sign in.
      expect((await login(authenticator, "https://evil.example")).status).toBe(401);
      // An unknown authenticator does not sign in.
      expect((await login(await SoftAuthenticator.create(alg))).status).toBe(401);
    });
  }

  it("uses an invite once and lets only admins invite", async () => {
    const { cookie } = await signInAs("admin");
    const invite = await json<{ token: string }>(
      await call("/api/v1/admin/invites", { cookie, body: { role: "admin" } }),
    );
    const register = async () => {
      const start = await call("/api/v1/invites/options", {
        body: { token: invite.token, displayName: "Neu" },
      });
      if (start.status !== 200) return start;
      const { challengeId, options } = await json<Options>(start);
      const response = await (await SoftAuthenticator.create()).register(options, ORIGIN);
      return call("/api/v1/invites/verify", {
        body: { token: invite.token, challengeId, response },
      });
    };
    expect((await register()).status).toBe(200);
    expect((await register()).status).toBe(404);

    const organiser = await signInAs("organiser");
    const denied = await call("/api/v1/admin/invites", {
      cookie: organiser.cookie,
      body: { role: "admin" },
    });
    expect(denied.status).toBe(403);
  });
});

describe("sessions", () => {
  it("rejects a missing, tampered, forged or revoked session", async () => {
    const { cookie } = await signInAs();
    expect((await call("/api/v1/admin/tournaments", { cookie })).status).toBe(200);
    expect((await call("/api/v1/admin/tournaments")).status).toBe(401);

    const value = cookie.slice(SESSION_COOKIE.length + 1);
    const [body, signature] = value.split(".") as [string, string];
    const payload = JSON.parse(atob(body.replaceAll("-", "+").replaceAll("_", "/"))) as {
      sid: string;
      exp: number;
    };
    // Another session id with the old signature.
    const forgedBody = btoa(JSON.stringify({ ...payload, sid: "someone-else" }))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    for (const bad of [
      `${forgedBody}.${signature}`,
      // Change the first character: it always differs, and the last one carries unused padding bits.
      `${body}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`,
      `${body}.`,
      "garbage",
    ]) {
      const res = await call("/api/v1/admin/tournaments", { cookie: `${SESSION_COOKIE}=${bad}` });
      expect(res.status).toBe(401);
    }

    await call("/api/v1/auth/logout", { cookie, body: {} });
    expect((await call("/api/v1/admin/tournaments", { cookie })).status).toBe(401);
  });

  it("refuses cross-site and form posts, and bodies over 64 KB", async () => {
    const { cookie } = await signInAs();
    const crossSite = await call("/api/v1/admin/tournaments", {
      cookie,
      body: {},
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);
    const foreignOrigin = await call("/api/v1/admin/tournaments", {
      cookie,
      body: {},
      headers: { origin: "https://evil.example" },
    });
    expect(foreignOrigin.status).toBe(403);
    const form = await call("/api/v1/admin/tournaments", {
      cookie,
      body: "slug=x",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(form.status).toBe(415);
    const big = await call("/api/v1/admin/tournaments", {
      cookie,
      body: JSON.stringify({ name: "x".repeat(70 * 1024) }),
    });
    expect(big.status).toBe(413);
  });

  it("hides another org's tournament", async () => {
    const owner = await signInAs();
    await createTournament(owner.cookie, "org-a-cup");
    const stranger = await signInAs();
    const res = await call("/api/v1/admin/tournaments/org-a-cup/state", {
      cookie: stranger.cookie,
    });
    expect(res.status).toBe(404);
    const write = await command(stranger.cookie, "org-a-cup", {
      type: "drawLots",
      expectedVersion: 1,
    });
    expect(write.status).toBe(404);
  });
});

describe("helper links", () => {
  it("enter results but cannot change settings", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "help-scope");
    const goal = await call(`/api/v1/helper/${token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    expect(goal.status).toBe(200);
    for (const cmd of [
      { type: "setTeams", expectedVersion: version + 1, teams: [] },
      { type: "drawLots", expectedVersion: version + 1 },
      { type: "rotateHelperLink", expectedVersion: version + 1, label: "mine" },
      { type: "setVisibility", expectedVersion: version + 1, visibility: "public" },
    ]) {
      const res = await call(`/api/v1/helper/${token}/commands`, { body: cmd });
      expect(res.status).toBe(403);
      expect((await json(res)).code).toBe("forbidden");
    }
    // Organiser routes do not accept the helper token either.
    expect((await call(`/api/v1/admin/tournaments/help-scope/state`)).status).toBe(401);
  });

  it("reach only their own tournament", async () => {
    const { cookie } = await signInAs();
    const a = await setUpCup(cookie, "help-a");
    await setUpCup(cookie, "help-b");
    // Match ids are the same in both cups; the token of A only reaches A.
    const res = await call(`/api/v1/helper/${a.token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    expect(res.status).toBe(200);
    const b = await json<{ matches: { id: string; status: string }[] }>(
      await call("/api/v1/admin/tournaments/help-b/state", { cookie }),
    );
    expect(b.matches.find((m) => m.id === "A-r1-1")?.status).toBe("scheduled");
  });

  it("stop working when revoked or rotated", async () => {
    const { cookie } = await signInAs();
    const { version, token, linkId } = await setUpCup(cookie, "help-revoke");
    const rotated = await json<{ version: number; data: { token: string; linkId: string } }>(
      await command(cookie, "help-revoke", {
        type: "rotateHelperLink",
        expectedVersion: version,
        label: "Feld 1",
        replaces: linkId,
      }),
    );
    const startOld = await call(`/api/v1/helper/${token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    expect(startOld.status).toBe(404);
    const startNew = await call(`/api/v1/helper/${rotated.data.token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    expect(startNew.status).toBe(200);
    const now = await json<{ version: number }>(startNew);

    await command(cookie, "help-revoke", {
      type: "revokeHelperLink",
      expectedVersion: now.version,
      linkId: rotated.data.linkId,
    });
    const revoked = await call(`/api/v1/helper/${rotated.data.token}/commands`, {
      body: { type: "goal", matchId: "A-r1-1", side: "home", delta: 1 },
    });
    expect(revoked.status).toBe(404);
    expect((await call(`/api/v1/helper/${rotated.data.token}/state`)).status).toBe(404);
    const stored = await env.DB.prepare("SELECT token_hash FROM helper_links WHERE id = ?")
      .bind(rotated.data.linkId)
      .first<{ token_hash: string }>();
    // Only the hash is stored.
    expect(stored?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.token_hash).not.toContain(rotated.data.token);
  });
});

describe("public snapshot", () => {
  it("hides drafts and answers 304 for an unchanged version", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "pub-cup");
    expect((await call("/api/v1/tournaments/pub-cup")).status).toBe(404);
    await command(cookie, "pub-cup", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const res = await call("/api/v1/tournaments/pub-cup");
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toBe(`"v${version + 1}"`);
    const body = await json<{ version: number; tournament: Record<string, unknown> }>(res);
    expect(body.version).toBe(version + 1);
    expect(body.tournament).not.toHaveProperty("lotSeed");
    const cached = await call("/api/v1/tournaments/pub-cup", {
      headers: { "if-none-match": String(etag) },
    });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");
  });
});
