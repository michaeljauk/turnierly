/**
 * Security fixes after the milestone 3 review: socket lifetimes and origins, undo ownership,
 * no-op visibility, audit limits, embed framing and a stored state that does not load.
 */
import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../src/auth/session";
import { call, command, helperTokenOf, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";
import { SoftAuthenticator } from "./helpers/passkey";

interface Answer {
  version: number;
  changed: boolean;
  code?: string;
}

async function connect(path: string, init: { cookie?: string; headers?: Record<string, string> }) {
  const res = await call(path, {
    headers: { upgrade: "websocket", ...init.headers },
    ...(init.cookie ? { cookie: init.cookie } : {}),
  });
  const ws = res.webSocket;
  let closeCode: number | undefined;
  let count = 0;
  if (ws) {
    ws.addEventListener("message", () => {
      count++;
    });
    ws.addEventListener("close", (event) => {
      closeCode = event.code;
    });
    ws.accept();
  }
  const closed = async (ms = 2000): Promise<number | undefined> => {
    const until = Date.now() + ms;
    while (closeCode === undefined && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 25));
    }
    return closeCode;
  };
  const messages = async (n: number, ms = 1500): Promise<boolean> => {
    const until = Date.now() + ms;
    while (count < n && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    return count >= n;
  };
  return { res, ws, closed, messages };
}

const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

const roomOf = async (slug: string) => {
  const row = await env.DB.prepare("SELECT id FROM tournaments WHERE slug = ?")
    .bind(slug)
    .first<{ id: string }>();
  return env.TOURNAMENT.get(env.TOURNAMENT.idFromName(String(row?.id)));
};

describe("socket lifetimes", () => {
  it("closes a replaced helper link's socket with 4403", async () => {
    const { cookie } = await signInAs();
    const { version, token, linkId } = await setUpCup(cookie, "sx-rotate");
    const sock = await connect(`/api/v1/helper/${token}/ws`, {});
    expect(sock.res.status).toBe(101);
    expect(await sock.messages(1)).toBe(true);
    await command(cookie, "sx-rotate", {
      type: "rotateHelperLink",
      expectedVersion: version,
      label: "Feld 1",
      replaces: linkId,
    });
    expect(await sock.closed()).toBe(4403);
  });

  it("closes the public socket with 4404 when the tournament goes back to draft", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "sx-draft");
    await command(cookie, "sx-draft", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const sock = await connect("/api/v1/tournaments/sx-draft/ws", {});
    await command(cookie, "sx-draft", {
      type: "setVisibility",
      expectedVersion: version + 1,
      visibility: "draft",
    });
    expect(await sock.closed()).toBe(4404);
  });

  it("closes the organiser socket with 4401 when the browser signs in again", async () => {
    // A real passkey login, so the second sign-in runs through signIn().
    const admin = await SoftAuthenticator.create();
    await env.DB.prepare("DELETE FROM setup").run();
    const start = await json<{ challengeId: string; options: never }>(
      await call("/api/v1/setup/options", {
        body: { token: "test-setup-token", displayName: "Leitung" },
      }),
    );
    const setup = await call("/api/v1/setup/verify", {
      body: {
        token: "test-setup-token",
        challengeId: start.challengeId,
        orgName: "FC Example",
        response: await admin.register(start.options, ORIGIN),
      },
    });
    const header = setup.headers.get("set-cookie") ?? "";
    const cookie = `${SESSION_COOKIE}=${new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(header)?.[1]}`;
    await setUpCup(cookie, "sx-relogin");
    const sock = await connect("/api/v1/admin/tournaments/sx-relogin/ws", { cookie });
    expect(sock.res.status).toBe(101);

    const options = await json<{ challengeId: string; options: never }>(
      await call("/api/v1/auth/login/options", { body: {} }),
    );
    const login = await call("/api/v1/auth/login/verify", {
      cookie,
      body: {
        challengeId: options.challengeId,
        response: await admin.login(options.options, ORIGIN),
      },
    });
    expect(login.status).toBe(200);
    expect(await sock.closed()).toBe(4401);
    // The old cookie no longer works.
    expect((await call("/api/v1/admin/tournaments", { cookie })).status).toBe(401);
  });

  it("refuses a helper socket from another site, but serves public sockets to any origin", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "sx-origin");
    const cross = await call(`/api/v1/helper/${token}/ws`, {
      headers: { upgrade: "websocket", "sec-fetch-site": "cross-site" },
    });
    expect(cross.status).toBe(403);
    await command(cookie, "sx-origin", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const embed = await connect("/api/v1/tournaments/sx-origin/ws", {
      headers: { origin: "https://club.example", "sec-fetch-site": "cross-site" },
    });
    expect(embed.res.status).toBe(101);
    embed.ws?.close(1000, "done");
  });
});

describe("undo ownership", () => {
  it("names the entry: a stale entryVersion is refused, the right one works", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "sx-undo");
    const second = await json<{ data: { linkId: string } }>(
      await command(cookie, "sx-undo", {
        type: "rotateHelperLink",
        expectedVersion: version,
        label: "Feld 2",
      }),
    );
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const mine = await json<Answer>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    // Another helper enters a goal after mine.
    await helperCommand(await helperTokenOf(cookie, "sx-undo", second.data.linkId), {
      type: "goal",
      matchId,
      side: "away",
      delta: 1,
    });
    const stale = await helperCommand(token, { type: "undo", matchId, entryVersion: mine.version });
    expect(stale.status).toBe(409);
    expect((await json(stale)).code).toBe("undoStale");
    // Without a version the undo names no entry of this phone: refused.
    const foreign = await helperCommand(token, { type: "undo", matchId });
    expect((await json(foreign)).code).toBe("notYourEntry");
    // The organiser may undo any entry.
    const organiser = await command(cookie, "sx-undo", { type: "undo", matchId });
    expect(organiser.status).toBe(200);
    // Now my goal is the newest entry again.
    const ok = await helperCommand(token, { type: "undo", matchId, entryVersion: mine.version });
    expect(ok.status).toBe(200);
  });
});

describe("organiser API details", () => {
  it("does not bump the version for the same visibility", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "sx-vis");
    const same = await json<Answer>(
      await command(cookie, "sx-vis", {
        type: "setVisibility",
        expectedVersion: version,
        visibility: "draft",
      }),
    );
    expect(same.changed).toBe(false);
    expect(same.version).toBe(version);
  });

  it("caps the audit list at 100 entries and cuts long values", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "sx-audit");
    const teams = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, name: `FC Example ${i}` }));
    // The cup's group teams stay, so the state stays valid.
    const keep = ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => ({ id, name: `FC ${id}` }));
    await json<Answer>(
      await command(cookie, "sx-audit", {
        type: "setTeams",
        expectedVersion: version,
        teams: [...keep, ...teams],
      }),
    );
    const list = await json<{ entries: { type: string; after: unknown }[] }>(
      await call("/api/v1/admin/tournaments/sx-audit/audit?limit=1000", { cookie }),
    );
    expect(list.entries.length).toBeLessThanOrEqual(100);
    // Newest first: the 66-team list is the first setTeams entry.
    const setTeams = list.entries.find((e) => e.type === "setTeams");
    expect(setTeams?.after).toMatchObject({ truncated: true });
  });

  it("sends no-store also with the 401", async () => {
    const res = await call("/api/v1/admin/tournaments");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("keeps framing open only for the embed page", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "sx-embed");
    await command(cookie, "sx-embed", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const embed = await call("/t/sx-embed/embed");
    expect(embed.headers.get("content-security-policy")).toContain("frame-ancestors *");
    const plan = await call("/t/sx-embed");
    expect(plan.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const api = await call("/api/v1/tournaments/sx-embed");
    expect(api.headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});

describe("a stored state that does not load", () => {
  it("serves the last good snapshot, shows the issue and refuses result entry", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "sx-broken");
    await command(cookie, "sx-broken", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const good = await json<{ version: number }>(await call("/api/v1/tournaments/sx-broken"));
    const stub = await roomOf("sx-broken");
    await runInDurableObject(stub, (_instance, state) => {
      const row = state.storage.sql.exec<{ state: string }>("SELECT state FROM doc").one();
      const parsed = JSON.parse(row.state) as { matches: { field: number }[] };
      // A field number the schema does not allow.
      for (const m of parsed.matches) m.field = 999;
      state.storage.sql.exec("UPDATE doc SET state = ?", JSON.stringify(parsed));
    });
    await evictDurableObject(stub);

    const pub = await call("/api/v1/tournaments/sx-broken");
    expect(pub.status).toBe(200);
    expect((await json<{ version: number }>(pub)).version).toBe(good.version);
    const admin = await json<{ broken: boolean; issues: { code: string }[] }>(
      await call("/api/v1/admin/tournaments/sx-broken/state", { cookie }),
    );
    expect(admin.broken).toBe(true);
    expect(admin.issues.map((i) => i.code)).toContain("storedStateInvalid");
    const entry = await helperCommand(token, { type: "startMatch", matchId: "A-r1-1" });
    expect(entry.status).toBe(409);
    expect((await json(entry)).code).toBe("stateInvalid");
  });
});
