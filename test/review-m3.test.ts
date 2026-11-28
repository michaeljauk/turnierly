/**
 * Cold review of commit 38599b0 (room, v1 API, passkeys, helper links). Each test states an
 * invariant the commit should hold and fails while the break exists.
 */
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/auth/crypto";
import { call, command, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";
import { SoftAuthenticator } from "./helpers/passkey";

interface Message {
  type: string;
  version: number;
}

/** Opens a WebSocket through the Worker; records messages and the close. */
async function connect(path: string, init: { cookie?: string; headers?: Record<string, string> }) {
  const res = await call(path, {
    headers: { upgrade: "websocket", ...init.headers },
    ...(init.cookie ? { cookie: init.cookie } : {}),
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error("no websocket");
  const messages: Message[] = [];
  let closed = false;
  ws.addEventListener("message", (event) => {
    messages.push(JSON.parse(String(event.data)) as Message);
  });
  ws.addEventListener("close", () => {
    closed = true;
  });
  ws.accept();
  /** Waits until `count` messages arrived or `ms` passed; true if they arrived. */
  const received = async (count: number, ms = 1500): Promise<boolean> => {
    const until = Date.now() + ms;
    while (messages.length < count && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 25));
    }
    return messages.length >= count;
  };
  const isClosed = async (ms = 1500): Promise<boolean> => {
    const until = Date.now() + ms;
    while (!closed && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
    return closed;
  };
  return { ws, messages, received, isClosed };
}

const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

const versionOf = async (cookie: string, slug: string): Promise<number> =>
  (
    await json<{ version: number }>(
      await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
    )
  ).version;

describe("review m3: sockets after revocation (invariants 1, 2, 6)", () => {
  it("closes the organiser socket when its session logs out", async () => {
    const a = await signInAs("organiser");
    const b = await signInAs("organiser", a.orgId);
    await setUpCup(a.cookie, "rv-logout");
    const sock = await connect("/api/v1/admin/tournaments/rv-logout/ws", { cookie: a.cookie });
    expect(await sock.received(1)).toBe(true);

    expect((await call("/api/v1/auth/logout", { cookie: a.cookie, body: {} })).status).toBe(200);
    // The logged-out session is dead for HTTP ...
    expect(
      (await call("/api/v1/admin/tournaments/rv-logout/state", { cookie: a.cookie })).status,
    ).toBe(401);
    // ... but another organiser's write still reaches the old socket with the admin snapshot.
    await command(b.cookie, "rv-logout", {
      type: "rotateHelperLink",
      expectedVersion: await versionOf(b.cookie, "rv-logout"),
      label: "Feld 9",
    });
    const leaked = await sock.received(2);
    sock.ws.close(1000, "done");
    expect(leaked).toBe(false);
  });

  it("closes a helper socket when its link is revoked", async () => {
    const { cookie } = await signInAs();
    const { version, token, linkId } = await setUpCup(cookie, "rv-helper");
    const sock = await connect(`/api/v1/helper/${token}/ws`, {});
    expect(await sock.received(1)).toBe(true);
    const revoked = await command(cookie, "rv-helper", {
      type: "revokeHelperLink",
      expectedVersion: version,
      linkId,
    });
    expect(revoked.status).toBe(200);
    expect((await call(`/api/v1/helper/${token}/state`)).status).toBe(404);
    // The draft tournament keeps streaming to the revoked link.
    await command(cookie, "rv-helper", {
      type: "rotateHelperLink",
      expectedVersion: version + 1,
      label: "Feld 2",
    });
    const leaked = await sock.received(3);
    sock.ws.close(1000, "done");
    expect(leaked).toBe(false);
  });

  it("stops the public socket when the tournament goes back to draft", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "rv-draft");
    await command(cookie, "rv-draft", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const sock = await connect("/api/v1/tournaments/rv-draft/ws", {});
    expect(await sock.received(1)).toBe(true);
    await command(cookie, "rv-draft", {
      type: "setVisibility",
      expectedVersion: version + 1,
      visibility: "draft",
    });
    expect((await call("/api/v1/tournaments/rv-draft")).status).toBe(404);
    await command(cookie, "rv-draft", {
      type: "setTeams",
      expectedVersion: version + 2,
      teams: ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => ({ id, name: `Geheim ${id}` })),
    });
    // Any snapshot of version >= the draft switch is draft data on a public socket.
    await sock.received(3);
    const draftMessages = sock.messages.filter((m) => m.version >= version + 2);
    sock.ws.close(1000, "done");
    expect(draftMessages).toEqual([]);
  });
});

describe("review m3: cross-site websocket hijacking (invariant 5)", () => {
  it("refuses the organiser socket from a foreign origin", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "rv-cswsh");
    const res = await call("/api/v1/admin/tournaments/rv-cswsh/ws", {
      cookie,
      headers: {
        upgrade: "websocket",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    });
    if (res.webSocket) {
      res.webSocket.accept();
      res.webSocket.close(1000, "done");
    }
    expect(res.status).toBe(403);
  });
});

describe("review m3: undo (invariant 7)", () => {
  it("does not let a helper's undo revert the organiser's later correction", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "rv-undo");
    const matchId = "A-r1-1";
    await helperCommand(token, { type: "startMatch", matchId });
    const goal = await json<{ version: number }>(
      await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 }),
    );
    // The organiser corrects the score to 3:0.
    const corrected = await command(cookie, "rv-undo", {
      type: "setScore",
      matchId,
      score: { home: 3, away: 0 },
      expectedVersion: goal.version,
    });
    expect(corrected.status).toBe(200);
    // The helper meant to take back his own goal; it reverts the organiser's correction.
    const undo = await helperCommand(token, { type: "undo", matchId });
    expect(undo.status).toBe(409);
  });
});

describe("review m3: client websocket traffic (invariant 8)", () => {
  it("closes a viewer socket that sends anything but ping", async () => {
    const { cookie } = await signInAs();
    const { version } = await setUpCup(cookie, "rv-spam");
    await command(cookie, "rv-spam", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const sock = await connect("/api/v1/tournaments/rv-spam/ws", {});
    expect(await sock.received(1)).toBe(true);
    // Each message wakes the room and counts against the Free plan's request budget.
    sock.ws.send("x".repeat(512 * 1024));
    for (let i = 0; i < 50; i++) sock.ws.send("spam");
    const closed = await sock.isClosed(2000);
    if (!closed) sock.ws.close(1000, "done");
    expect(closed).toBe(true);
  });
});

describe("review m3: unauthenticated D1 writes (invariant 8)", () => {
  it("prunes expired login challenges instead of keeping every row", async () => {
    await env.DB.prepare(
      `INSERT INTO auth_challenges (id, challenge, purpose, expires_at)
       VALUES ('rv-stale', 'x', 'login', 1)`,
    ).run();
    for (let i = 0; i < 5; i++) {
      expect((await call("/api/v1/auth/login/options", { body: {} })).status).toBe(200);
    }
    const stale = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM auth_challenges WHERE expires_at <= ?",
    )
      .bind(Math.floor(Date.now() / 1000))
      .first<{ n: number }>();
    expect(stale?.n).toBe(0);
  });
});

describe("review m3: invites (invariant 3)", () => {
  it("keeps the invite when the registration cannot be stored", async () => {
    const { cookie } = await signInAs("admin");
    const invite = await json<{ token: string }>(
      await call("/api/v1/admin/invites", { cookie, body: { role: "organiser" } }),
    );
    const start = await json<{ challengeId: string; options: never }>(
      await call("/api/v1/invites/options", { body: { token: invite.token, displayName: "Neu" } }),
    );
    const authenticator = await SoftAuthenticator.create();
    const response = await authenticator.register(start.options, ORIGIN);
    // A credential id that already exists makes the user insert fail after the invite is used.
    const owner = await signInAs("organiser");
    await env.DB.prepare(
      "INSERT INTO passkey_credentials (id, user_id, public_key, counter) VALUES (?, ?, 'x', 0)",
    )
      .bind(authenticator.id, owner.userId)
      .run();
    const res = await call("/api/v1/invites/verify", {
      body: { token: invite.token, challengeId: start.challengeId, response },
    });
    expect(res.status).toBe(409);
    const used = await env.DB.prepare("SELECT used_at FROM invites WHERE token_hash = ?")
      .bind(await sha256Hex(invite.token))
      .first<{ used_at: string | null }>();
    expect(used).not.toBeNull();
    expect(used?.used_at ?? null).toBeNull();
  });
});

describe("review m3: security headers (invariant 9)", () => {
  it("sends a CSP with frame-ancestors on HTML and JSON", async () => {
    for (const path of ["/", "/api/v1/setup"]) {
      const res = await call(path);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, path).toMatch(/frame-ancestors 'none'/);
    }
  });
});
