import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomId, sha256Hex } from "../src/auth/crypto";
import { clearOidcCache } from "../src/auth/oidc";
import { readSession, SESSION_COOKIE } from "../src/auth/session";
import app from "../src/index.tsx";
import { OIDC_COOKIE } from "../src/routes/oidc";
import { ORIGIN, signInAs } from "./helpers/api";
import { FakeProvider } from "./helpers/oidc-provider";
import { SoftAuthenticator } from "./helpers/passkey";

const ISSUER = "https://idp.example.org/realms/fc-example";
const ENTRA_TENANT = "0f0e0d0c-0b0a-4000-8000-000000000001";
const ENTRA_ISSUER = `https://login.microsoftonline.com/${ENTRA_TENANT}/v2.0`;

type TestEnv = Env & Record<string, unknown>;

/**
 * The test bindings plus OIDC settings. `defineProperty`, not an assignment: the bindings object
 * may pass an assignment through to the shared env, and later tests would see OIDC switched on.
 */
const withOidc = (extra: Record<string, string>): TestEnv => {
  const out = Object.create(env) as TestEnv;
  for (const [key, value] of Object.entries(extra)) {
    Object.defineProperty(out, key, { value, enumerable: true });
  }
  return out;
};

/** The real database, kept before any test wraps it. */
const realDb = env.DB;

/**
 * The env with another database binding. `defineProperty`, not an assignment: the bindings object
 * may pass an assignment through to the shared env.
 */
const withDb = (base: TestEnv, db: Partial<D1Database>): TestEnv =>
  Object.defineProperty(base, "DB", { value: db, enumerable: true });

/** A browser request through the whole app with the given env and cookies. */
function get(
  testEnv: Env,
  path: string,
  cookies: Record<string, string> = {},
  headers: Record<string, string> = {},
): Promise<Response> {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return Promise.resolve(
    app.request(
      `${ORIGIN}${path}`,
      { headers: { ...headers, ...(cookie ? { cookie } : {}) }, redirect: "manual" },
      testEnv,
    ),
  );
}

/** Cookies a response sets, by name. An empty value means the cookie was deleted. */
function setCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const index = (pair ?? "").indexOf("=");
    out[(pair ?? "").slice(0, index)] = (pair ?? "").slice(index + 1);
  }
  return out;
}

/** Fetch Metadata of a navigation from this site's own pages. */
const SAME = { "sec-fetch-site": "same-origin" };

/** A JSON POST to the API as a page of this site sends it. */
function post(
  testEnv: Env,
  path: string,
  cookie: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(
      `${ORIGIN}${path}`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      },
      testEnv,
    ),
  );
}

let provider: FakeProvider;
let testEnv: TestEnv;

async function useProvider(issuer = ISSUER, extra: Record<string, string> = {}, alg?: "ES256") {
  provider = await FakeProvider.create({ issuer, ...(alg ? { alg } : {}) });
  testEnv = withOidc({ ...provider.env, ...extra });
  vi.spyOn(globalThis, "fetch").mockImplementation(provider.fetch);
}

beforeEach(() => clearOidcCache());
afterEach(() => vi.restoreAllMocks());

interface Flow {
  start: Response;
  callback: Response;
  cookies: Record<string, string>;
  callbackPath: string;
}

/**
 * Runs a sign-in: start route, the fake provider, callback. `claims` change the ID token.
 * `cookies` go to both requests (a session for the link flow).
 */
async function signInFlow(
  query = "",
  claims: Record<string, unknown> = {},
  cookies: Record<string, string> = {},
): Promise<Flow> {
  const start = await get(testEnv, `/auth/oidc/start${query}`, cookies, SAME);
  expect(start.status).toBe(302);
  const state = setCookies(start)[OIDC_COOKIE];
  expect(state).toBeTruthy();
  const callbackPath = provider.authorize(start.headers.get("location") ?? "", claims);
  const callback = await get(testEnv, callbackPath, { ...cookies, [OIDC_COOKIE]: state as string });
  return { start, callback, cookies: setCookies(callback), callbackPath };
}

/** The error code and reason of an OIDC error page. */
async function failure(res: Response): Promise<{ code: string; reason: string }> {
  const html = await res.text();
  return {
    code: /data-oidc-error="([A-Za-z]+)"/.exec(html)?.[1] ?? `no error page (${res.status})`,
    reason: /data-oidc-reason="?[^>]*>([^<]*)</.exec(html)?.[1] ?? "",
  };
}

/** Creates a user with a linked OIDC account and returns its id. */
async function linkedUser(issuer: string, subject: string): Promise<string> {
  const { userId } = await signInAs("organiser");
  await env.DB.prepare(
    "INSERT INTO oidc_identities (id, issuer, subject, user_id, email) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(randomId(), issuer, subject, userId, "erika@example.org")
    .run();
  return userId;
}

const count = async (sql: string, ...binds: unknown[]): Promise<number> =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? 0;

async function meOf(cookie: string | undefined): Promise<Record<string, unknown>> {
  const res = await app.request(
    `${ORIGIN}/api/v1/auth/me`,
    { headers: { cookie: `${SESSION_COOKIE}=${cookie ?? ""}` } },
    env,
  );
  return (await res.json()) as Record<string, unknown>;
}

describe("OIDC not configured", () => {
  it("has no routes and no button", async () => {
    for (const path of ["/auth/oidc/start", "/auth/oidc/callback?code=x&state=y"]) {
      expect((await get(env, path)).status).toBe(404);
    }
    const login = await (await get(env, "/login")).text();
    expect(login).not.toContain("data-oidc");
    expect(login).not.toContain("/auth/oidc/start");
    const { token } = await createInviteToken("organiser", env);
    const invite = await (await get(env, `/invite/${token}`)).text();
    expect(invite).toContain('data-auth="invite"');
    expect(invite).not.toContain("data-oidc");
  });

  it("stays off when a setting is missing or names no Entra tenant", async () => {
    const partial = withOidc({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "client-1" });
    expect((await get(partial, "/auth/oidc/start")).status).toBe(404);
    const common = withOidc({
      OIDC_ISSUER: "https://login.microsoftonline.com/common/v2.0",
      OIDC_CLIENT_ID: "client-1",
      OIDC_CLIENT_SECRET: "secret-1",
    });
    expect((await get(common, "/auth/oidc/start")).status).toBe(404);
    expect(await (await get(common, "/login")).text()).not.toContain("data-oidc");
  });
});

describe("OIDC sign-in", () => {
  beforeEach(() => useProvider());

  it("shows the button on the login and invite pages, with the default or the set label", async () => {
    const login = await (await get(testEnv, "/login?next=%2Fadmin")).text();
    expect(login).toContain('data-oidc="login"');
    expect(login).toContain("Mit Organisation anmelden");
    expect(login).toContain('href="/auth/oidc/start?next=%2Fadmin"');
    expect(await (await get(testEnv, "/login?lang=en")).text()).toContain(
      "Sign in with organisation",
    );
    const { token } = await createInviteToken("organiser");
    expect(await (await get(testEnv, `/invite/${token}`)).text()).toContain('data-oidc="invite"');
    const labelled = withOidc({ ...provider.env, OIDC_LABEL: "Mit FC Example anmelden" });
    expect(await (await get(labelled, "/login")).text()).toContain("Mit FC Example anmelden");
  });

  it("signs in a linked account with code, PKCE S256, state and nonce", async () => {
    const userId = await linkedUser(ISSUER, "subject-happy");
    const flow = await signInFlow("?next=%2Fadmin%2Ft%2Fcup", { sub: "subject-happy" });
    const authorize = new URL(flow.start.headers.get("location") ?? "");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/oidc/callback`);
    expect(authorize.searchParams.get("scope")).toBe("openid profile email");
    expect(authorize.searchParams.get("nonce")).toBeTruthy();
    // The state cookie is host-only, secure and HttpOnly.
    const stateLine = flow.start.headers.getSetCookie().join("\n");
    expect(stateLine).toMatch(/__Host-turnierwand_oidc=[^;]+;.*HttpOnly/);
    expect(stateLine).toContain("Secure");

    expect(flow.callback.status).toBe(302);
    expect(flow.callback.headers.get("location")).toBe("/admin/t/cup");
    expect(provider.tokenRequests.at(-1)?.get("code_verifier")).toBeTruthy();
    const me = await meOf(flow.cookies[SESSION_COOKIE]);
    expect(me.userId).toBe(userId);
    // The state is gone and the browser's state cookie is deleted.
    expect(flow.cookies[OIDC_COOKIE]).toBe("");
  });

  it("sends a next path of another host to the tournament list", async () => {
    await linkedUser(ISSUER, "subject-next");
    const flow = await signInFlow("?next=%2F%2Fevil.example%2Fx", { sub: "subject-next" });
    expect(flow.callback.headers.get("location")).toBe("/admin");
  });

  it("signs in with an ES256 provider too", async () => {
    vi.restoreAllMocks();
    await useProvider(ISSUER, {}, "ES256");
    await linkedUser(ISSUER, "subject-es256");
    const flow = await signInFlow("", { sub: "subject-es256" });
    expect(flow.callback.status).toBe(302);
    expect(flow.cookies[SESSION_COOKIE]).toBeTruthy();
  });

  it("refuses a wrong nonce", async () => {
    await linkedUser(ISSUER, "subject-nonce");
    const flow = await signInFlow("", { sub: "subject-nonce", nonce: "another-nonce" });
    expect(flow.callback.status).toBe(403);
    expect(await failure(flow.callback)).toEqual({ code: "tokenInvalid", reason: "nonce" });
    expect(flow.cookies[SESSION_COOKIE]).toBeUndefined();
  });

  it("refuses a replayed state and a callback without the state cookie", async () => {
    await linkedUser(ISSUER, "subject-replay");
    const flow = await signInFlow("", { sub: "subject-replay" });
    expect(flow.callback.status).toBe(302);
    const state = new URL(flow.callbackPath, ORIGIN).searchParams.get("state") as string;
    const replay = await get(testEnv, flow.callbackPath, { [OIDC_COOKIE]: state });
    expect(replay.status).toBe(400);
    expect(await failure(replay)).toEqual({ code: "stateInvalid", reason: "state" });

    // A callback in a browser that did not start the sign-in (login CSRF).
    const start = await get(testEnv, "/auth/oidc/start");
    const path = provider.authorize(start.headers.get("location") ?? "", { sub: "subject-replay" });
    const foreign = await get(testEnv, path);
    expect(await failure(foreign)).toEqual({ code: "stateInvalid", reason: "browser" });
    expect(setCookies(foreign)[SESSION_COOKIE]).toBeUndefined();
  });

  it("refuses an expired token", async () => {
    await linkedUser(ISSUER, "subject-expired");
    const now = Math.floor(Date.now() / 1000);
    const flow = await signInFlow("", {
      sub: "subject-expired",
      iat: now - 3600,
      exp: now - 600,
    });
    expect(await failure(flow.callback)).toEqual({ code: "tokenInvalid", reason: "expired" });
  });

  it("refuses a token for another client", async () => {
    await linkedUser(ISSUER, "subject-aud");
    const flow = await signInFlow("", { sub: "subject-aud", aud: "another-client" });
    expect(await failure(flow.callback)).toEqual({ code: "tokenInvalid", reason: "audience" });
  });

  it("refuses a forged signature and alg none", async () => {
    await linkedUser(ISSUER, "subject-forged");
    const none = await signInFlow("", { sub: "subject-forged", __alg: "none" });
    expect(await failure(none.callback)).toEqual({ code: "tokenInvalid", reason: "algorithm" });
    await provider.forge();
    const forged = await signInFlow("", { sub: "subject-forged" });
    expect(await failure(forged.callback)).toEqual({ code: "tokenInvalid", reason: "signature" });
  });

  it("creates nobody for an account without a link and without an invite", async () => {
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const flow = await signInFlow("", { sub: "subject-unknown" });
    expect(flow.callback.status).toBe(403);
    expect(await failure(flow.callback)).toEqual({ code: "noAccount", reason: "not linked" });
    expect(flow.cookies[SESSION_COOKIE]).toBeUndefined();
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users);
    // A made-up invite does not even start the flow.
    const invite = await get(testEnv, "/auth/oidc/start?invite=notaninvite", {}, SAME);
    expect(await failure(invite)).toEqual({ code: "inviteInvalid", reason: "invite" });
  });

  it("refuses a start from another site", async () => {
    const res = await get(testEnv, "/auth/oidc/start", {}, { "sec-fetch-site": "cross-site" });
    expect(await failure(res)).toEqual({ code: "crossSite", reason: "sec-fetch-site" });
  });

  it("binds the first sign-in to an invite, which decides the role", async () => {
    const admin = await signInAs("admin");
    const created = await app.request(
      `${ORIGIN}/api/v1/admin/invites`,
      {
        method: "POST",
        headers: { cookie: admin.cookie, "content-type": "application/json" },
        body: JSON.stringify({ role: "organiser" }),
      },
      testEnv,
    );
    const { token } = (await created.json()) as { token: string };
    const flow = await signInFlow(`?invite=${token}`, {
      sub: "subject-invited",
      name: "Max Example",
    });
    expect(flow.callback.status).toBe(302);
    const me = await meOf(flow.cookies[SESSION_COOKIE]);
    expect(me).toMatchObject({ orgId: admin.orgId, role: "organiser", displayName: "Max Example" });
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM invites WHERE token_hash IS NOT NULL AND used_by = ?",
        me.userId,
      ),
    ).toBe(1);
    // The invite is used: a second account cannot take it.
    const again = await get(testEnv, `/auth/oidc/start?invite=${token}`, {}, SAME);
    expect(await failure(again)).toEqual({ code: "inviteInvalid", reason: "invite" });
    // The linked account now signs in directly.
    const login = await signInFlow("", { sub: "subject-invited" });
    expect((await meOf(login.cookies[SESSION_COOKIE])).userId).toBe(me.userId);
  });

  it("links an account from the account page and keeps the last sign-in method", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const session = { [SESSION_COOKIE]: cookie.slice(SESSION_COOKIE.length + 1) };
    const page = await (await get(testEnv, "/admin/account", session)).text();
    expect(page).toContain('href="/auth/oidc/start?link=1"');

    const flow = await signInFlow("?link=1", { sub: "subject-link" }, session);
    expect(flow.callback.status).toBe(302);
    // The callback links nothing: it sends the user to the confirmation page.
    const confirmPath = flow.callback.headers.get("location") ?? "";
    expect(confirmPath).toMatch(/^\/admin\/account\/link\/[A-Za-z0-9_-]{22}$/);
    expect(await count("SELECT COUNT(*) AS n FROM oidc_identities WHERE user_id = ?", userId)).toBe(
      0,
    );
    const confirmPage = await (await get(testEnv, confirmPath, session)).text();
    expect(confirmPage).toContain("erika@example.org");
    expect(confirmPage).toContain("idp.example.org");
    expect(confirmPage).toContain('data-action="confirm-link"');
    const id = confirmPath.split("/").at(-1);
    const confirmed = await post(testEnv, "/api/v1/admin/account/oidc/confirm", cookie, { id });
    expect(confirmed.status).toBe(200);
    // Single use.
    const again = await post(testEnv, "/api/v1/admin/account/oidc/confirm", cookie, { id });
    expect(again.status).toBe(404);
    expect(((await again.json()) as { code: string }).code).toBe("pendingLinkInvalid");
    const row = await env.DB.prepare("SELECT id FROM oidc_identities WHERE user_id = ?")
      .bind(userId)
      .first<{ id: string }>();
    expect(row).not.toBeNull();

    // This user has no passkey: the linked account is the last sign-in method.
    const accountPage = await (await get(testEnv, "/admin/account", session)).text();
    expect(accountPage).toMatch(/data-action="unlink"[^>]*disabled/);
    const unlink = (id: string) =>
      app.request(
        `${ORIGIN}/api/v1/admin/account/oidc/unlink`,
        {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ id }),
        },
        testEnv,
      );
    const refused = await unlink(row?.id as string);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe("lastSignInMethod");
    await env.DB.prepare(
      "INSERT INTO passkey_credentials (id, user_id, public_key) VALUES (?, ?, 'key')",
    )
      .bind(randomId(), userId)
      .run();
    expect((await unlink(row?.id as string)).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM oidc_identities WHERE user_id = ?", userId)).toBe(
      0,
    );
  });

  it("does not link an account of another user or without the session", async () => {
    await linkedUser(ISSUER, "subject-taken");
    const { cookie } = await signInAs("organiser");
    const session = { [SESSION_COOKIE]: cookie.slice(SESSION_COOKIE.length + 1) };
    const taken = await signInFlow("?link=1", { sub: "subject-taken" }, session);
    expect(await failure(taken.callback)).toEqual({ code: "identityLinked", reason: "linked" });

    const start = await get(testEnv, "/auth/oidc/start?link=1", session, SAME);
    const path = provider.authorize(start.headers.get("location") ?? "", { sub: "subject-free" });
    const state = setCookies(start)[OIDC_COOKIE] as string;
    const lost = await get(testEnv, path, { [OIDC_COOKIE]: state });
    expect(await failure(lost)).toEqual({ code: "linkSignedOut", reason: "session" });
  });
});

describe("OIDC allowed domains", () => {
  beforeEach(() => useProvider(ISSUER, { OIDC_ALLOWED_DOMAINS: "example.org, Example.com" }));

  it("admits a verified address of an allowed domain only", async () => {
    await linkedUser(ISSUER, "subject-domain");
    const other = await signInFlow("", { sub: "subject-domain", email: "erika@other.example" });
    expect(await failure(other.callback)).toEqual({ code: "domainNotAllowed", reason: "domain" });
    const unverified = await signInFlow("", { sub: "subject-domain", email_verified: false });
    expect(await failure(unverified.callback)).toEqual({
      code: "domainNotAllowed",
      reason: "no verified address",
    });
    const allowed = await signInFlow("", { sub: "subject-domain", email: "erika@example.com" });
    expect(allowed.callback.status).toBe(302);
  });
});

describe("OIDC with an Entra ID tenant", () => {
  beforeEach(() => useProvider(ENTRA_ISSUER, { OIDC_ALLOWED_DOMAINS: "example.org" }));

  it("signs in a tenant account and trusts its upn for the domain check", async () => {
    await linkedUser(ENTRA_ISSUER, "subject-entra");
    const flow = await signInFlow("", {
      sub: "subject-entra",
      tid: ENTRA_TENANT,
      email: undefined,
      email_verified: undefined,
      upn: "erika@example.org",
    });
    expect(flow.callback.status).toBe(302);
  });

  it("refuses a token of another tenant", async () => {
    await linkedUser(ENTRA_ISSUER, "subject-tenant");
    const flow = await signInFlow("", {
      sub: "subject-tenant",
      tid: "0f0e0d0c-0b0a-4000-8000-000000000002",
      upn: "erika@example.org",
    });
    expect(await failure(flow.callback)).toEqual({ code: "tokenInvalid", reason: "tenant" });
  });
});

/** The cookie value of a session cookie header, for `get`. */
const sessionOf = (cookie: string): Record<string, string> => ({
  [SESSION_COOKIE]: cookie.slice(SESSION_COOKIE.length + 1),
});

/** Moves a session's last real authentication into the past. */
async function ageSession(cookie: string, minutes: number): Promise<void> {
  const user = await readSession(env, cookie.slice(SESSION_COOKIE.length + 1));
  await env.DB.prepare("UPDATE sessions SET auth_at = ? WHERE id = ?")
    .bind(Math.floor(Date.now() / 1000) - minutes * 60, user?.sessionId)
    .run();
}

/** Starts a flow and plays the provider; returns the callback path and the state cookie. */
async function startAndAuthorize(
  query: string,
  claims: Record<string, unknown>,
  cookies: Record<string, string> = {},
): Promise<{ path: string; state: string; start: Response }> {
  const start = await get(testEnv, `/auth/oidc/start${query}`, cookies, SAME);
  expect(start.status).toBe(302);
  const path = provider.authorize(start.headers.get("location") ?? "", claims);
  return { path, state: setCookies(start)[OIDC_COOKIE] as string, start };
}

async function createInviteToken(
  role: "admin" | "organiser",
  on: Env = testEnv,
): Promise<{ token: string; orgId: string }> {
  const admin = await signInAs("admin");
  const res = await post(on, "/api/v1/admin/invites", admin.cookie, { role });
  return { token: ((await res.json()) as { token: string }).token, orgId: admin.orgId };
}

const codeOf = async (res: Response): Promise<string> =>
  ((await res.json()) as { code: string }).code;

describe("OIDC token checks", () => {
  beforeEach(() => useProvider());

  it("refuses a token of another issuer and a discovery document of another issuer", async () => {
    await linkedUser(ISSUER, "subject-iss");
    const flow = await signInFlow("", { sub: "subject-iss", iss: "https://other.example.org" });
    expect(await failure(flow.callback)).toEqual({ code: "tokenInvalid", reason: "issuer" });
    clearOidcCache();
    provider.discoveryIssuer = "https://other.example.org";
    const start = await get(testEnv, "/auth/oidc/start", {}, SAME);
    expect(start.status).toBe(502);
    expect(await failure(start)).toEqual({ code: "unavailable", reason: "issuer mismatch" });
  });

  it("checks azp for a list audience and any azp", async () => {
    await linkedUser(ISSUER, "subject-azp");
    const list = await signInFlow("", { sub: "subject-azp", aud: ["client-1", "other"] });
    expect(await failure(list.callback)).toEqual({
      code: "tokenInvalid",
      reason: "authorized party",
    });
    const foreign = await signInFlow("", { sub: "subject-azp", azp: "other" });
    expect(await failure(foreign.callback)).toEqual({
      code: "tokenInvalid",
      reason: "authorized party",
    });
    const ok = await signInFlow("", {
      sub: "subject-azp",
      aud: ["client-1", "other"],
      azp: "client-1",
    });
    expect(ok.callback.status).toBe(302);
  });

  it("refuses a token issued in the future or not yet valid", async () => {
    await linkedUser(ISSUER, "subject-time");
    const now = Math.floor(Date.now() / 1000);
    const future = await signInFlow("", { sub: "subject-time", iat: now + 600, exp: now + 900 });
    expect(await failure(future.callback)).toEqual({
      code: "tokenInvalid",
      reason: "issued in the future",
    });
    const early = await signInFlow("", { sub: "subject-time", nbf: now + 600 });
    expect(await failure(early.callback)).toEqual({
      code: "tokenInvalid",
      reason: "not yet valid",
    });
  });

  it("reloads the key set once for an unknown kid, so key rotation works", async () => {
    await linkedUser(ISSUER, "subject-kid");
    expect((await signInFlow("", { sub: "subject-kid" })).callback.status).toBe(302);
    expect(provider.jwksFetches).toBe(1);
    await provider.rotate();
    expect((await signInFlow("", { sub: "subject-kid" })).callback.status).toBe(302);
    expect(provider.jwksFetches).toBe(2);
    const unknown = await signInFlow("", { sub: "subject-kid", __kid: "no-such-key" });
    expect(await failure(unknown.callback)).toEqual({
      code: "tokenInvalid",
      reason: "unknown key",
    });
    expect(provider.jwksFetches).toBe(3);
  });

  it("refuses a token without kid when the key set has several keys", async () => {
    await linkedUser(ISSUER, "subject-nokid");
    expect((await signInFlow("", { sub: "subject-nokid", __kid: undefined })).callback.status).toBe(
      302,
    );
    await provider.publishExtraKey();
    clearOidcCache();
    const several = await signInFlow("", { sub: "subject-nokid", __kid: undefined });
    expect(await failure(several.callback)).toEqual({
      code: "tokenInvalid",
      reason: "unknown key",
    });
  });

  it("refuses a DER-encoded ES256 signature", async () => {
    vi.restoreAllMocks();
    await useProvider(ISSUER, {}, "ES256");
    await linkedUser(ISSUER, "subject-der");
    const der = await signInFlow("", { sub: "subject-der", __der: true });
    expect(await failure(der.callback)).toEqual({ code: "tokenInvalid", reason: "signature" });
  });

  it("shows the error page for a malformed header or a broken key", async () => {
    await linkedUser(ISSUER, "subject-broken");
    const header = await signInFlow("", { sub: "subject-broken", __rawHeader: "null" });
    expect(header.callback.status).toBe(403);
    expect(await failure(header.callback)).toEqual({ code: "tokenInvalid", reason: "format" });
    provider.brokenJwk = true;
    clearOidcCache();
    const key = await signInFlow("", { sub: "subject-broken" });
    expect(key.callback.status).toBe(403);
    expect(await failure(key.callback)).toEqual({ code: "tokenInvalid", reason: "key" });
  });
});

describe("OIDC races and invites", () => {
  beforeEach(() => useProvider());

  it("lets only one of two parallel replays of a callback through", async () => {
    await linkedUser(ISSUER, "subject-race");
    const { path, state } = await startAndAuthorize("", { sub: "subject-race" });
    const results = await Promise.all([
      get(testEnv, path, { [OIDC_COOKIE]: state }),
      get(testEnv, path, { [OIDC_COOKIE]: state }),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([302, 400]);
    expect(results.filter((r) => setCookies(r)[SESSION_COOKIE])).toHaveLength(1);
  });

  it("lets only one of two parallel sign-ins use one invite", async () => {
    const { token } = await createInviteToken("organiser");
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const a = await startAndAuthorize(`?invite=${token}`, { sub: "subject-race-a" });
    const b = await startAndAuthorize(`?invite=${token}`, { sub: "subject-race-b" });
    const results = await Promise.all([
      get(testEnv, a.path, { [OIDC_COOKIE]: a.state }),
      get(testEnv, b.path, { [OIDC_COOKIE]: b.state }),
    ]);
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([302, 403]);
    const loser = results.find((r) => r.status === 403) as Response;
    expect(await failure(loser)).toEqual({ code: "inviteInvalid", reason: "invite" });
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users + 1);
  });

  it("gives an admin invite the admin role", async () => {
    const { token, orgId } = await createInviteToken("admin");
    const flow = await signInFlow(`?invite=${token}`, { sub: "subject-admin-invite" });
    expect(await meOf(flow.cookies[SESSION_COOKIE])).toMatchObject({ orgId, role: "admin" });
  });

  it("shows a generic error, not 'already linked', for a database error on an invite", async () => {
    const { token } = await createInviteToken("organiser");
    const { path, state } = await startAndAuthorize(`?invite=${token}`, { sub: "subject-db" });
    const broken = withDb(withOidc(provider.env), {
      prepare: (sql: string) => realDb.prepare(sql),
      batch: () => Promise.reject(new Error("D1_ERROR: storage unavailable")),
    });
    const res = await get(broken, path, { [OIDC_COOKIE]: state });
    expect(await failure(res)).toEqual({ code: "failed", reason: "database" });
  });
});

describe("OIDC account flows", () => {
  beforeEach(() => useProvider());

  it("refuses a cross-site start of a link or an invite, also without Fetch Metadata", async () => {
    const { cookie } = await signInAs("organiser");
    const { token } = await createInviteToken("organiser");
    for (const query of ["?link=1", `?invite=${token}`]) {
      for (const headers of [{ "sec-fetch-site": "cross-site" }, {}] as Record<string, string>[]) {
        const res = await get(testEnv, `/auth/oidc/start${query}`, sessionOf(cookie), headers);
        expect(await failure(res)).toEqual({ code: "crossSite", reason: "sec-fetch-site" });
      }
    }
    // A matching Origin is proof too.
    const withOrigin = await get(testEnv, "/auth/oidc/start?link=1", sessionOf(cookie), {
      origin: ORIGIN,
    });
    expect(withOrigin.status).toBe(302);
  });

  it("asks for a fresh authentication for invites, links and a reauth only", async () => {
    const { cookie } = await signInAs("organiser");
    const { token } = await createInviteToken("organiser");
    const params = async (query: string, e: Env = testEnv) => {
      const res = await get(e, `/auth/oidc/start${query}`, sessionOf(cookie), SAME);
      const url = new URL(res.headers.get("location") ?? "");
      return { prompt: url.searchParams.get("prompt"), maxAge: url.searchParams.get("max_age") };
    };
    const fresh = { prompt: "select_account", maxAge: "0" };
    expect(await params("?link=1")).toEqual(fresh);
    expect(await params(`?invite=${token}`)).toEqual(fresh);
    expect(await params("?reauth=1&next=%2Fadmin%2Faccount")).toEqual(fresh);
    expect(await params("")).toEqual({ prompt: null, maxAge: null });
    const consent = withOidc({ ...provider.env, OIDC_PROMPT: "consent" });
    expect(await params("?link=1", consent)).toEqual({ prompt: "consent", maxAge: "0" });
    const invalid = withOidc({ ...provider.env, OIDC_PROMPT: "none" });
    expect(await params("?link=1", invalid)).toEqual(fresh);
    // The login page passes "sign in again" on to the organisation button.
    const login = await (await get(testEnv, "/login?next=%2Fadmin%2Faccount&reauth=1")).text();
    expect(login).toContain('href="/auth/oidc/start?next=%2Fadmin%2Faccount&amp;reauth=1"');
  });

  it("needs a recent sign-in to link an account or add a passkey", async () => {
    const { cookie } = await signInAs("organiser");
    await ageSession(cookie, 20);
    const start = await get(testEnv, "/auth/oidc/start?link=1", sessionOf(cookie), SAME);
    expect(start.status).toBe(302);
    expect(start.headers.get("location")).toBe("/login?next=%2Fadmin%2Faccount&reauth=1");
    expect(setCookies(start)[OIDC_COOKIE]).toBeUndefined();
    const page = await (await get(testEnv, "/admin/account", sessionOf(cookie))).text();
    expect(page).toContain('data-slot="reauth"');
    expect(page).not.toContain('data-action="add-passkey"');
    expect(page).not.toContain("/auth/oidc/start?link=1");
    const options = await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {});
    expect(options.status).toBe(403);
    expect(await codeOf(options)).toBe("reauthRequired");
    // The check runs again when the passkey comes back.
    const fresh = await signInAs("organiser");
    const started = await post(testEnv, "/api/v1/admin/account/passkey/options", fresh.cookie, {});
    expect(started.status).toBe(200);
    const begun = (await started.json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; user: { id: string } };
    };
    await ageSession(fresh.cookie, 20);
    const late = await post(testEnv, "/api/v1/admin/account/passkey/verify", fresh.cookie, {
      challengeId: begun.challengeId,
      response: await (await SoftAuthenticator.create()).register(begun.options, ORIGIN),
    });
    expect(late.status).toBe(403);
    expect(await codeOf(late)).toBe("reauthRequired");
  });

  it("confirms a pending link only in the session that started it, and not after it expired", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const flow = await signInFlow("?link=1", { sub: "subject-pending" }, sessionOf(cookie));
    const id = (flow.callback.headers.get("location") ?? "").split("/").at(-1);
    // Another session of the same user and another user cannot confirm it or see it.
    const { createSession } = await import("../src/auth/session");
    const sameUser = `${SESSION_COOKIE}=${(await createSession(env, userId, Math.floor(Date.now() / 1000))).cookie}`;
    const other = (await signInAs("organiser")).cookie;
    for (const foreign of [sameUser, other]) {
      const res = await post(testEnv, "/api/v1/admin/account/oidc/confirm", foreign, { id });
      expect(res.status).toBe(404);
      expect((await get(testEnv, `/admin/account/link/${id}`, sessionOf(foreign))).status).toBe(
        404,
      );
    }
    // The pending link is still there for its own session.
    expect((await get(testEnv, `/admin/account/link/${id}`, sessionOf(cookie))).status).toBe(200);
    await env.DB.prepare("UPDATE oidc_pending_links SET expires_at = 0 WHERE id = ?")
      .bind(id)
      .run();
    const expired = await post(testEnv, "/api/v1/admin/account/oidc/confirm", cookie, { id });
    expect(expired.status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM oidc_identities WHERE user_id = ?", userId)).toBe(
      0,
    );
  });

  it("refuses a link callback after the session changed", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const { path, state } = await startAndAuthorize(
      "?link=1",
      { sub: "subject-swap" },
      sessionOf(cookie),
    );
    // A new sign-in of the same user in between ends the old session and starts another one.
    const { createSession } = await import("../src/auth/session");
    const fresh = await createSession(env, userId, Math.floor(Date.now() / 1000));
    const res = await get(testEnv, path, { [OIDC_COOKIE]: state, [SESSION_COOKIE]: fresh.cookie });
    expect(await failure(res)).toEqual({ code: "linkSignedOut", reason: "session" });
  });

  it("adds a passkey for a signed-in user, bound to the session", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const authenticator = await SoftAuthenticator.create();
    const start = await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {});
    expect(start.status).toBe(200);
    const { challengeId, options } = (await start.json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; user: { id: string } };
    };
    const response = await authenticator.register(options, ORIGIN);
    // The challenge belongs to this session: another session of the user cannot use it.
    const { createSession } = await import("../src/auth/session");
    const other = await createSession(env, userId, Math.floor(Date.now() / 1000));
    const foreign = await post(
      testEnv,
      "/api/v1/admin/account/passkey/verify",
      `${SESSION_COOKIE}=${other.cookie}`,
      { challengeId, response },
    );
    expect(foreign.status).toBe(400);
    expect(await codeOf(foreign)).toBe("passkeyRejected");

    const again = await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {});
    const second = (await again.json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; user: { id: string } };
    };
    const verified = await post(testEnv, "/api/v1/admin/account/passkey/verify", cookie, {
      challengeId: second.challengeId,
      response: await authenticator.register(second.options, ORIGIN),
    });
    expect(verified.status).toBe(200);
    expect(
      await count("SELECT COUNT(*) AS n FROM passkey_credentials WHERE user_id = ?", userId),
    ).toBe(1);

    // The new passkey signs in.
    const login = await post(testEnv, "/api/v1/auth/login/options", "", {});
    const loginStart = (await login.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const assertion = await authenticator.login(loginStart.options, ORIGIN);
    const signedIn = await post(testEnv, "/api/v1/auth/login/verify", "", {
      challengeId: loginStart.challengeId,
      response: assertion,
    });
    expect(signedIn.status).toBe(200);
    expect(((await signedIn.json()) as { userId: string }).userId).toBe(userId);
  });

  it("keeps a working method when the user has an account of an old issuer", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const oldId = randomId();
    const currentId = randomId();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
      ).bind(oldId, "https://old-idp.example.org", "subject-old", userId),
      env.DB.prepare(
        "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
      ).bind(currentId, ISSUER, "subject-current", userId),
    ]);
    const page = await (await get(testEnv, "/admin/account", sessionOf(cookie))).text();
    expect(page).toContain(`data-account="${oldId}" data-active="false"`);
    const refused = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: currentId,
    });
    expect(refused.status).toBe(409);
    expect(await codeOf(refused)).toBe("lastSignInMethod");
    const removed = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, { id: oldId });
    expect(removed.status).toBe(200);
  });

  it("does not unlink another user's account and needs a same-site JSON request", async () => {
    const otherUser = await linkedUser(ISSUER, "subject-foreign");
    const foreign = await env.DB.prepare("SELECT id FROM oidc_identities WHERE user_id = ?")
      .bind(otherUser)
      .first<{ id: string }>();
    const { cookie } = await signInAs("organiser");
    const res = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: foreign?.id,
    });
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe("notFound");
    const crossSite = await post(
      testEnv,
      "/api/v1/admin/account/oidc/unlink",
      cookie,
      { id: foreign?.id },
      { "sec-fetch-site": "cross-site" },
    );
    expect(crossSite.status).toBe(403);
    const form = await app.request(
      `${ORIGIN}/api/v1/admin/account/oidc/unlink`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: `id=${foreign?.id}`,
      },
      testEnv,
    );
    expect(form.status).toBe(415);
    expect(await count("SELECT COUNT(*) AS n FROM oidc_identities WHERE id = ?", foreign?.id)).toBe(
      1,
    );
  });
});

describe("OIDC with Google as issuer", () => {
  beforeEach(() =>
    useProvider("https://accounts.google.com", { OIDC_ALLOWED_DOMAINS: "example.org" }),
  );

  it("needs the hosted domain claim when domains are set", async () => {
    await linkedUser("https://accounts.google.com", "subject-google");
    const consumer = await signInFlow("", { sub: "subject-google" });
    expect(await failure(consumer.callback)).toEqual({
      code: "domainNotAllowed",
      reason: "hosted domain",
    });
    const workspace = await signInFlow("", { sub: "subject-google", hd: "example.org" });
    expect(workspace.callback.status).toBe(302);
  });
});

describe("account page while OIDC is off", () => {
  /** A database that fails every statement on an OIDC table, as before migration 0004. */
  const withoutOidcTables = (extra: Record<string, string> = {}): TestEnv => {
    return withDb(withOidc(extra), {
      prepare: (sql: string) => {
        if (sql.includes("oidc_")) throw new Error("D1_ERROR: no such table");
        return realDb.prepare(sql);
      },
      batch: <T>(statements: D1PreparedStatement[]) => realDb.batch<T>(statements),
    });
  };

  it("renders the account page and answers 404 for the OIDC account API without the OIDC tables", async () => {
    // Earlier tests in this file must not have switched OIDC on in the shared env.
    expect((env as Env).OIDC_ISSUER).toBeUndefined();
    const { cookie } = await signInAs("organiser");
    const off = withoutOidcTables();
    const page = await get(off, "/admin/account", sessionOf(cookie));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).not.toContain("/auth/oidc/start");
    expect(html).not.toContain("data-account=");
    for (const path of [
      "/api/v1/admin/account/oidc/unlink",
      "/api/v1/admin/account/oidc/confirm",
    ]) {
      const res = await post(off, path, cookie, { id: "x" });
      expect(res.status).toBe(404);
    }
    const { token } = await createInviteToken("organiser", env);
    for (const path of ["/login", `/invite/${token}`, "/admin"]) {
      expect((await get(off, path, sessionOf(cookie))).status).toBe(200);
    }
  });

  it("control: the same database refuses the account page while OIDC is on", async () => {
    const { cookie } = await signInAs("organiser");
    const on = withoutOidcTables({
      OIDC_ISSUER: ISSUER,
      OIDC_CLIENT_ID: "client-1",
      OIDC_CLIENT_SECRET: "secret-1",
    });
    const page = await get(on, "/admin/account", sessionOf(cookie));
    expect(page.status).toBe(500);
  });
});

describe("OIDC fresh authentication", () => {
  beforeEach(() => useProvider());

  /** True if the account page offers the actions that need a recent sign-in. */
  const recentOn = async (sessionCookie: string | undefined): Promise<boolean> => {
    const html = await (
      await get(testEnv, "/admin/account", { [SESSION_COOKIE]: sessionCookie ?? "" })
    ).text();
    expect(html).toContain("<h1>");
    return html.includes('data-action="add-passkey"');
  };

  it("makes an OIDC session recent only with a fresh auth_time", async () => {
    await linkedUser(ISSUER, "subject-authtime");
    const now = Math.floor(Date.now() / 1000);
    const silent = await signInFlow("", { sub: "subject-authtime", auth_time: undefined });
    expect(silent.callback.status).toBe(302);
    expect(await recentOn(silent.cookies[SESSION_COOKIE])).toBe(false);
    const stale = await signInFlow("", { sub: "subject-authtime", auth_time: now - 3600 });
    expect(await recentOn(stale.cookies[SESSION_COOKIE])).toBe(false);
    const future = await signInFlow("", { sub: "subject-authtime", auth_time: now + 3600 });
    expect(await recentOn(future.cookies[SESSION_COOKIE])).toBe(false);
    const fresh = await signInFlow("", { sub: "subject-authtime", auth_time: now - 30 });
    expect(await recentOn(fresh.cookies[SESSION_COOKIE])).toBe(true);
  });

  it("makes a passkey sign-in recent", async () => {
    const authenticator = await SoftAuthenticator.create();
    const { cookie, userId } = await signInAs("organiser");
    const begin = (await (
      await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {})
    ).json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; user: { id: string } };
    };
    await post(testEnv, "/api/v1/admin/account/passkey/verify", cookie, {
      challengeId: begin.challengeId,
      response: await authenticator.register(begin.options, ORIGIN),
    });
    const login = await post(testEnv, "/api/v1/auth/login/options", "", {});
    const started = (await login.json()) as { challengeId: string; options: { challenge: string } };
    const verified = await post(testEnv, "/api/v1/auth/login/verify", "", {
      challengeId: started.challengeId,
      response: await authenticator.login(started.options, ORIGIN),
    });
    expect(((await verified.json()) as { userId: string }).userId).toBe(userId);
    expect(await recentOn(setCookies(verified)[SESSION_COOKIE])).toBe(true);
  });

  it("refuses a reauth, a link or an invite without a fresh auth_time", async () => {
    await linkedUser(ISSUER, "subject-reauth");
    const reauth = await signInFlow("?reauth=1", { sub: "subject-reauth", auth_time: undefined });
    expect(await failure(reauth.callback)).toEqual({ code: "notFresh", reason: "auth_time" });
    expect(reauth.cookies[SESSION_COOKIE]).toBeUndefined();
    // An auth_time in the future is no proof either.
    const ahead = await signInFlow("?reauth=1", {
      sub: "subject-reauth",
      auth_time: Math.floor(Date.now() / 1000) + 3600,
    });
    expect(await failure(ahead.callback)).toEqual({ code: "notFresh", reason: "auth_time" });
    const ok = await signInFlow("?reauth=1", { sub: "subject-reauth" });
    expect(await recentOn(ok.cookies[SESSION_COOKIE])).toBe(true);

    const { cookie, userId } = await signInAs("organiser");
    const now = Math.floor(Date.now() / 1000);
    const link = await signInFlow(
      "?link=1",
      { sub: "subject-stale-link", auth_time: now - 600 },
      sessionOf(cookie),
    );
    expect(await failure(link.callback)).toEqual({ code: "notFresh", reason: "auth_time" });
    expect(
      await count("SELECT COUNT(*) AS n FROM oidc_pending_links WHERE user_id = ?", userId),
    ).toBe(0);

    const { token } = await createInviteToken("organiser");
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const invite = await signInFlow(`?invite=${token}`, {
      sub: "subject-stale-invite",
      auth_time: undefined,
    });
    expect(await failure(invite.callback)).toEqual({ code: "notFresh", reason: "auth_time" });
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users);
  });

  it("accepts only an auth_time from the running flow", async () => {
    await linkedUser(ISSUER, "subject-flow-start");
    // Inside the 5 minute window, but from before the flow started: a provider session the
    // browser already held, answered silently.
    const before = Math.floor(Date.now() / 1000) - 120;
    const reauth = await signInFlow("?reauth=1", { sub: "subject-flow-start", auth_time: before });
    expect(await failure(reauth.callback)).toEqual({ code: "notFresh", reason: "auth_time" });
    const plain = await signInFlow("", { sub: "subject-flow-start", auth_time: before });
    expect(plain.callback.status).toBe(302);
    expect(await recentOn(plain.cookies[SESSION_COOKIE])).toBe(false);
  });

  it("treats invites and links as fresh flows even if the stored flag says otherwise", async () => {
    const { token } = await createInviteToken("organiser");
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const { path, state } = await startAndAuthorize(`?invite=${token}`, {
      sub: "subject-flag",
      auth_time: undefined,
    });
    await env.DB.prepare("UPDATE oidc_states SET fresh = 0 WHERE id = ?").bind(state).run();
    const res = await get(testEnv, path, { [OIDC_COOKIE]: state });
    expect(await failure(res)).toEqual({ code: "notFresh", reason: "auth_time" });
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users);
  });

  it("labels a pending link with a verified address only", async () => {
    const { cookie } = await signInAs("organiser");
    const unverified = await signInFlow(
      "?link=1",
      { sub: "subject-unverified-label", email: "victim@example.org", email_verified: false },
      sessionOf(cookie),
    );
    const page = await (
      await get(testEnv, unverified.callback.headers.get("location") ?? "", sessionOf(cookie))
    ).text();
    expect(page).not.toContain("victim@example.org");
    expect(page).toContain("Adresse nicht bestätigt (subject-)");
    const id = (unverified.callback.headers.get("location") ?? "").split("/").at(-1);
    expect((await post(testEnv, "/api/v1/admin/account/oidc/confirm", cookie, { id })).status).toBe(
      200,
    );
    const stored = await env.DB.prepare("SELECT email FROM oidc_identities WHERE subject = ?")
      .bind("subject-unverified-label")
      .first<{ email: string | null }>();
    expect(stored).toEqual({ email: null });
    const account = await (await get(testEnv, "/admin/account", sessionOf(cookie))).text();
    expect(account).toContain("Adresse nicht bestätigt (subject-)");

    const verified = await signInFlow(
      "?link=1",
      { sub: "subject-verified-label", email: "erika@example.org" },
      sessionOf(cookie),
    );
    const verifiedPage = await (
      await get(testEnv, verified.callback.headers.get("location") ?? "", sessionOf(cookie))
    ).text();
    expect(verifiedPage).toContain("erika@example.org");
  });

  it("does not send a login on to the sign-in routes or the API", async () => {
    await linkedUser(ISSUER, "subject-next-auth");
    for (const next of [
      "/auth/oidc/start?link=1",
      "/%61uth/oidc/start?link=1",
      "/admin/../auth/oidc/start?invite=x",
      "/api/v1/admin/invites",
    ]) {
      const flow = await signInFlow(`?next=${encodeURIComponent(next)}`, {
        sub: "subject-next-auth",
      });
      expect({ next, location: flow.callback.headers.get("location") }).toEqual({
        next,
        location: "/admin",
      });
    }
    const allowed = await signInFlow(`?next=${encodeURIComponent("/authors")}`, {
      sub: "subject-next-auth",
    });
    expect(allowed.callback.headers.get("location")).toBe("/authors");
  });

  it("needs a recent sign-in to confirm a link and to unlink", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const flow = await signInFlow("?link=1", { sub: "subject-late-confirm" }, sessionOf(cookie));
    const id = (flow.callback.headers.get("location") ?? "").split("/").at(-1);
    await ageSession(cookie, 20);
    const confirm = await post(testEnv, "/api/v1/admin/account/oidc/confirm", cookie, { id });
    expect(confirm.status).toBe(403);
    expect(await codeOf(confirm)).toBe("reauthRequired");

    const identity = randomId();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
      ).bind(identity, ISSUER, "subject-late-unlink", userId),
      env.DB.prepare(
        "INSERT INTO passkey_credentials (id, user_id, public_key) VALUES (?, ?, 'key')",
      ).bind(randomId(), userId),
    ]);
    const unlink = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: identity,
    });
    expect(unlink.status).toBe(403);
    expect(await codeOf(unlink)).toBe("reauthRequired");
    const page = await (await get(testEnv, "/admin/account", sessionOf(cookie))).text();
    expect(page).toMatch(/data-action="unlink"[^>]*disabled/);
  });

  it("keeps one open passkey challenge per session", async () => {
    const { cookie } = await signInAs("organiser");
    const first = (await (
      await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {})
    ).json()) as {
      challengeId: string;
      options: { challenge: string; rp: { id: string }; user: { id: string } };
    };
    for (let i = 0; i < 3; i++) {
      await post(testEnv, "/api/v1/admin/account/passkey/options", cookie, {});
    }
    const user = await readSession(env, cookie.slice(SESSION_COOKIE.length + 1));
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM account_challenges WHERE session_id = ?",
        user?.sessionId,
      ),
    ).toBe(1);
    // The replaced challenge no longer works.
    const late = await post(testEnv, "/api/v1/admin/account/passkey/verify", cookie, {
      challengeId: first.challengeId,
      response: await (await SoftAuthenticator.create()).register(first.options, ORIGIN),
    });
    expect(late.status).toBe(400);
  });
});

describe("safeNextPath in the browser", () => {
  it("refuses the sign-in routes and the API", async () => {
    const { safeNextPath } = await import("../public/js/policy.js");
    for (const next of ["/auth/oidc/start?link=1", "/api/v1/admin/invites", "/auth", "/API/x"]) {
      expect({ next, path: safeNextPath(next, ORIGIN) }).toEqual({ next, path: null });
    }
    expect(safeNextPath("/admin/account", ORIGIN)).toBe("/admin/account");
    expect(safeNextPath("/authors", ORIGIN)).toBe("/authors");
  });
});

describe("OIDC allowed groups", () => {
  const GROUP_A = "0f0e0d0c-0b0a-4000-8000-0000000000a1";
  const GROUP_B = "0f0e0d0c-0b0a-4000-8000-0000000000a2";
  beforeEach(() =>
    useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: `${GROUP_A}, ${GROUP_B.toUpperCase()}` }),
  );

  it("signs in an account in one of the groups", async () => {
    await linkedUser(ISSUER, "subject-group-in");
    const flow = await signInFlow("", { sub: "subject-group-in", groups: ["other", GROUP_B] });
    expect(flow.callback.status).toBe(302);
    expect(flow.cookies[SESSION_COOKIE]).toBeTruthy();
  });

  it("refuses an account outside the groups or without a groups claim", async () => {
    await linkedUser(ISSUER, "subject-group-out");
    const outside = await signInFlow("", { sub: "subject-group-out", groups: ["other"] });
    expect(outside.callback.status).toBe(403);
    expect(await failure(outside.callback)).toEqual({ code: "notInGroup", reason: "group" });
    expect(outside.cookies[SESSION_COOKIE]).toBeUndefined();
    const missing = await signInFlow("", { sub: "subject-group-out" });
    expect(await failure(missing.callback)).toEqual({
      code: "notInGroup",
      reason: "no groups claim",
    });
  });

  it("names the group overage as the cause", async () => {
    await linkedUser(ISSUER, "subject-overage");
    const named = await signInFlow("", {
      sub: "subject-overage",
      _claim_names: { groups: "src1" },
      _claim_sources: { src1: { endpoint: "https://graph.example.org/x" } },
    });
    expect(await failure(named.callback)).toEqual({
      code: "groupOverage",
      reason: "group overage",
    });
    const flagged = await signInFlow("", { sub: "subject-overage", hasgroups: true });
    expect(await failure(flagged.callback)).toEqual({
      code: "groupOverage",
      reason: "group overage",
    });
  });

  it("checks the groups for invites and links too", async () => {
    const { token } = await createInviteToken("organiser");
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const invite = await signInFlow(`?invite=${token}`, {
      sub: "subject-group-invite",
      groups: ["other"],
    });
    expect(await failure(invite.callback)).toEqual({ code: "notInGroup", reason: "group" });
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users);

    const { cookie, userId } = await signInAs("organiser");
    const link = await signInFlow("?link=1", { sub: "subject-group-link" }, sessionOf(cookie));
    expect(await failure(link.callback)).toEqual({
      code: "notInGroup",
      reason: "no groups claim",
    });
    expect(
      await count("SELECT COUNT(*) AS n FROM oidc_pending_links WHERE user_id = ?", userId),
    ).toBe(0);
  });

  it("refuses a groups claim that is not a flat list of ids", async () => {
    await linkedUser(ISSUER, "subject-group-shape");
    const text = await signInFlow("", { sub: "subject-group-shape", groups: GROUP_A });
    expect(await failure(text.callback)).toEqual({
      code: "notInGroup",
      reason: "no groups claim",
    });
    expect(text.cookies[SESSION_COOKIE]).toBeUndefined();
    const nested = await signInFlow("", { sub: "subject-group-shape", groups: [[GROUP_A]] });
    expect(await failure(nested.callback)).toEqual({ code: "notInGroup", reason: "group" });
    expect(nested.cookies[SESSION_COOKIE]).toBeUndefined();
  });

  it("checks the groups when a signed-in organiser signs in again", async () => {
    await linkedUser(ISSUER, "subject-group-reauth");
    const outside = await signInFlow("?reauth=1", {
      sub: "subject-group-reauth",
      groups: ["other"],
    });
    expect(await failure(outside.callback)).toEqual({ code: "notInGroup", reason: "group" });
    expect(outside.cookies[SESSION_COOKIE]).toBeUndefined();
    const inside = await signInFlow("?reauth=1", {
      sub: "subject-group-reauth",
      groups: [GROUP_A],
    });
    expect(inside.callback.status).toBe(302);
    expect(inside.cookies[SESSION_COOKIE]).toBeTruthy();
  });

  it.each(["   ", " , "])(
    "refuses every sign-in while the setting %j names no group id",
    async (value) => {
      vi.restoreAllMocks();
      await useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: value });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const subject = `subject-group-blank-${value.includes(",") ? "comma" : "space"}`;
      await linkedUser(ISSUER, subject);
      const flow = await signInFlow("", { sub: subject, groups: [GROUP_A] });
      expect(flow.callback.status).toBe(403);
      expect(await failure(flow.callback)).toEqual({ code: "groupConfig", reason: "config" });
      expect(flow.cookies[SESSION_COOKIE]).toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        "oidc config: OIDC_ALLOWED_GROUPS is set but names no group id",
      );
    },
  );

  it("treats an empty setting as unset", async () => {
    vi.restoreAllMocks();
    await useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: "" });
    await linkedUser(ISSUER, "subject-group-empty");
    // No group check.
    const empty = await signInFlow("", { sub: "subject-group-empty" });
    expect(empty.callback.status).toBe(302);
  });

  it("checks nothing while OIDC_ALLOWED_GROUPS is unset", async () => {
    vi.restoreAllMocks();
    await useProvider();
    await linkedUser(ISSUER, "subject-group-off");
    const flow = await signInFlow("", { sub: "subject-group-off", groups: ["other"] });
    expect(flow.callback.status).toBe(302);
    const overage = await signInFlow("", { sub: "subject-group-off", hasgroups: true });
    expect(overage.callback.status).toBe(302);
  });
});

describe("OIDC allowed groups and passkeys", () => {
  const GROUP = "0f0e0d0c-0b0a-4000-8000-0000000000b1";
  /** The same provider without the group setting. */
  let gateOff: TestEnv;
  beforeEach(async () => {
    await useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: GROUP });
    gateOff = withOidc(provider.env);
  });

  interface PasskeyStart {
    challengeId: string;
    options: { challenge: string; rp: { id: string }; user: { id: string } };
  }

  /** Asks for the options of a new passkey on the account page. */
  const addOptions = (on: Env, cookie: string): Promise<Response> =>
    post(on, "/api/v1/admin/account/passkey/options", cookie, {});

  /** Adds a passkey through the account page; answers the verify response. */
  async function addPasskey(
    on: Env,
    cookie: string,
    authenticator: SoftAuthenticator,
    start?: PasskeyStart,
  ): Promise<Response> {
    const begin = start ?? ((await (await addOptions(on, cookie)).json()) as PasskeyStart);
    return post(on, "/api/v1/admin/account/passkey/verify", cookie, {
      challengeId: begin.challengeId,
      response: await authenticator.register(begin.options, ORIGIN),
    });
  }

  /** Signs in with a passkey on the login page. */
  async function passkeyLogin(on: Env, authenticator: SoftAuthenticator): Promise<Response> {
    const started = (await (await post(on, "/api/v1/auth/login/options", "", {})).json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    return post(on, "/api/v1/auth/login/verify", "", {
      challengeId: started.challengeId,
      response: await authenticator.login(started.options, ORIGIN),
    });
  }

  const link = (userId: string, subject: string): Promise<D1Result> =>
    env.DB.prepare("INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)")
      .bind(randomId(), ISSUER, subject, userId)
      .run();

  it("lets a linked organiser use passkeys only while the gate is off", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const authenticator = await SoftAuthenticator.create();
    expect((await addPasskey(gateOff, cookie, authenticator)).status).toBe(200);
    // Without a linked account the group does not govern the organiser.
    expect((await passkeyLogin(testEnv, authenticator)).status).toBe(200);
    const pending = (await (await addOptions(testEnv, cookie)).json()) as PasskeyStart;

    await link(userId, "subject-passkey-organiser");
    const login = await passkeyLogin(testEnv, authenticator);
    expect(login.status).toBe(403);
    expect(await codeOf(login)).toBe("organisationSignInOnly");
    expect(setCookies(login)[SESSION_COOKIE]).toBeUndefined();

    const options = await addOptions(testEnv, cookie);
    expect(options.status).toBe(403);
    expect(await codeOf(options)).toBe("organisationSignInOnly");
    // Options sent before the link do not add a passkey after it.
    const second = await SoftAuthenticator.create();
    const late = await addPasskey(testEnv, cookie, second, pending);
    expect(late.status).toBe(403);
    expect(await codeOf(late)).toBe("organisationSignInOnly");
    expect(
      await count("SELECT COUNT(*) AS n FROM passkey_credentials WHERE user_id = ?", userId),
    ).toBe(1);

    // The same organiser with the gate off.
    expect((await passkeyLogin(gateOff, authenticator)).status).toBe(200);
    expect((await addPasskey(gateOff, cookie, second)).status).toBe(200);
  });

  it("governs an organiser whose link belongs to an issuer that is no longer configured", async () => {
    const { cookie, userId } = await signInAs("organiser");
    const authenticator = await SoftAuthenticator.create();
    expect((await addPasskey(gateOff, cookie, authenticator)).status).toBe(200);
    await env.DB.prepare(
      "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
    )
      .bind(
        randomId(),
        "https://old-idp.example.org/realms/fc-example",
        "subject-old-issuer-stale",
        userId,
      )
      .run();
    const login = await passkeyLogin(testEnv, authenticator);
    expect(login.status).toBe(403);
    expect(await codeOf(login)).toBe("organisationSignInOnly");
    // The old link does not sign in, so the link of the configured issuer stays.
    const current = randomId();
    await env.DB.prepare(
      "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
    )
      .bind(current, ISSUER, "subject-old-issuer-current", userId)
      .run();
    const unlink = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: current,
    });
    expect(unlink.status).toBe(409);
    expect(await codeOf(unlink)).toBe("lastSignInMethod");
    expect((await passkeyLogin(gateOff, authenticator)).status).toBe(200);
  });

  it.each(["   ", " , "])(
    "keeps passkeys off and invites on the provider while the setting %j names no id",
    async (value) => {
      const blank = withOidc({ ...provider.env, OIDC_ALLOWED_GROUPS: value });
      const { cookie, userId } = await signInAs("organiser");
      const authenticator = await SoftAuthenticator.create();
      expect((await addPasskey(gateOff, cookie, authenticator)).status).toBe(200);
      await link(userId, `subject-passkey-blank-${value.includes(",") ? "comma" : "space"}`);
      const login = await passkeyLogin(blank, authenticator);
      expect(login.status).toBe(403);
      expect(await codeOf(login)).toBe("organisationSignInOnly");

      const { token } = await createInviteToken("organiser");
      const options = await post(blank, "/api/v1/invites/options", "", {
        token,
        displayName: "Erika Muster",
      });
      expect(options.status).toBe(403);
      expect(await codeOf(options)).toBe("inviteNeedsOrganisation");
    },
  );

  it("keeps passkeys and passkey invites while the setting is empty", async () => {
    const empty = withOidc({ ...provider.env, OIDC_ALLOWED_GROUPS: "" });
    const { cookie, userId } = await signInAs("organiser");
    const authenticator = await SoftAuthenticator.create();
    expect((await addPasskey(gateOff, cookie, authenticator)).status).toBe(200);
    await link(userId, "subject-passkey-empty");
    expect((await passkeyLogin(empty, authenticator)).status).toBe(200);
    const { token } = await createInviteToken("organiser");
    const options = await post(empty, "/api/v1/invites/options", "", {
      token,
      displayName: "Erika Muster",
    });
    expect(options.status).toBe(200);
  });

  it("keeps passkeys for a linked admin while the gate is on", async () => {
    const { cookie, userId } = await signInAs("admin");
    await link(userId, "subject-passkey-admin");
    const options = await addOptions(testEnv, cookie);
    expect(options.status).toBe(200);
    const authenticator = await SoftAuthenticator.create();
    const added = await addPasskey(testEnv, cookie, authenticator, await options.json());
    expect(added.status).toBe(200);
    const login = await passkeyLogin(testEnv, authenticator);
    expect(login.status).toBe(200);
    expect(setCookies(login)[SESSION_COOKIE]).toBeTruthy();
  });

  it("keeps the last linked account of a governed organiser and says why on the page", async () => {
    const { cookie, userId } = await signInAs("organiser");
    expect((await addPasskey(gateOff, cookie, await SoftAuthenticator.create())).status).toBe(200);
    const identity = randomId();
    await env.DB.prepare(
      "INSERT INTO oidc_identities (id, issuer, subject, user_id) VALUES (?, ?, ?, ?)",
    )
      .bind(identity, ISSUER, "subject-passkey-last", userId)
      .run();

    const page = await (await get(testEnv, "/admin/account", sessionOf(cookie))).text();
    expect(page).toContain('data-slot="passkeys-off"');
    expect(page).not.toContain('data-action="add-passkey"');
    expect(page).toMatch(/data-action="unlink"[^>]*disabled/);
    const kept = await post(testEnv, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: identity,
    });
    expect(kept.status).toBe(409);
    expect(await codeOf(kept)).toBe("lastSignInMethod");

    // With the gate off the passkey counts, so the account can go.
    const offPage = await (await get(gateOff, "/admin/account", sessionOf(cookie))).text();
    expect(offPage).not.toContain('data-slot="passkeys-off"');
    expect(offPage).toContain('data-action="add-passkey"');
    const removed = await post(gateOff, "/api/v1/admin/account/oidc/unlink", cookie, {
      id: identity,
    });
    expect(removed.status).toBe(200);
  });
});

describe("OIDC allowed groups and invites", () => {
  const GROUP = "0f0e0d0c-0b0a-4000-8000-0000000000c1";
  /** The same provider without the group setting. */
  let gateOff: TestEnv;
  beforeEach(async () => {
    await useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: GROUP });
    gateOff = withOidc(provider.env);
  });

  interface InviteStart {
    challengeId: string;
    options: { challenge: string; rp: { id: string }; user: { id: string } };
  }

  const inviteOptions = (on: Env, token: string): Promise<Response> =>
    post(on, "/api/v1/invites/options", "", { token, displayName: "Erika Muster" });

  async function inviteVerify(on: Env, token: string, start: InviteStart): Promise<Response> {
    return post(on, "/api/v1/invites/verify", "", {
      token,
      challengeId: start.challengeId,
      response: await (await SoftAuthenticator.create()).register(start.options, ORIGIN),
    });
  }

  const invitePage = async (on: Env, token: string): Promise<string> =>
    (await get(on, `/invite/${token}`)).text();

  it("accepts an organiser invite only through the organisation sign-in", async () => {
    const { token } = await createInviteToken("organiser");
    const page = await invitePage(testEnv, token);
    expect(page).not.toContain('data-auth="invite"');
    expect(page).toContain('data-oidc="invite"');
    expect(await invitePage(gateOff, token)).toContain('data-auth="invite"');

    const refused = await inviteOptions(testEnv, token);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("inviteNeedsOrganisation");
    // Options from before the gate do not accept the invite with a passkey after it.
    const before = await inviteOptions(gateOff, token);
    expect(before.status).toBe(200);
    const start = (await before.json()) as InviteStart;
    const users = await count("SELECT COUNT(*) AS n FROM users");
    const late = await inviteVerify(testEnv, token, start);
    expect(late.status).toBe(403);
    expect(await codeOf(late)).toBe("inviteNeedsOrganisation");
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(users);

    // With the gate off the passkey accepts the same invite.
    expect((await inviteVerify(gateOff, token, start)).status).toBe(200);
  });

  it("accepts an organiser invite through the organisation sign-in in the group", async () => {
    const { token } = await createInviteToken("organiser");
    const flow = await signInFlow(`?invite=${token}`, {
      sub: "subject-invite-gate",
      groups: [GROUP],
    });
    expect(flow.callback.status).toBe(302);
    expect(await meOf(flow.cookies[SESSION_COOKIE])).toMatchObject({ role: "organiser" });
  });

  it("keeps both ways in for an admin invite", async () => {
    const { token } = await createInviteToken("admin");
    const page = await invitePage(testEnv, token);
    expect(page).toContain('data-auth="invite"');
    expect(page).toContain('data-oidc="invite"');
    const options = await inviteOptions(testEnv, token);
    expect(options.status).toBe(200);
    const verified = await inviteVerify(testEnv, token, (await options.json()) as InviteStart);
    expect(verified.status).toBe(200);
  });
});

describe("OIDC invite page states", () => {
  const GROUP = "0f0e0d0c-0b0a-4000-8000-0000000000c1";
  const FORM = 'data-auth="invite"';
  const PROVIDER_CARD = 'data-oidc="invite"';
  const PROVIDER_LINK = "/auth/oidc/start?invite=";

  const page = async (on: Env, token: string) => {
    const res = await get(on, `/invite/${token}`);
    return { status: res.status, html: await res.text() };
  };
  const markUsed = async (token: string) =>
    env.DB.prepare("UPDATE invites SET used_at = '2026-12-01T09:00:00Z' WHERE token_hash = ?")
      .bind(await sha256Hex(token))
      .run();
  const markExpired = async (token: string) =>
    env.DB.prepare("UPDATE invites SET expires_at = 1 WHERE token_hash = ?")
      .bind(await sha256Hex(token))
      .run();

  describe("with the group gate on", () => {
    beforeEach(() => useProvider(ISSUER, { OIDC_ALLOWED_GROUPS: GROUP }));

    it("shows an organiser invite as the provider card only", async () => {
      const { token } = await createInviteToken("organiser");
      const { status, html } = await page(testEnv, token);
      expect(status).toBe(200);
      expect(html).toContain(PROVIDER_CARD);
      expect(html).toContain(`${PROVIDER_LINK}${token}`);
      expect(html).toContain("Du wirst als Veranstalter eingeladen");
      expect(html).toMatch(/<a class="button" href="\/auth\/oidc\/start\?invite=/);
      expect(html).not.toContain(FORM);
      expect(html).not.toContain('name="displayName"');
    });

    it("shows an admin invite as the form and the ghost provider button", async () => {
      const { token } = await createInviteToken("admin");
      const { html } = await page(testEnv, token);
      expect(html).toContain(FORM);
      expect(html).toContain('name="displayName"');
      expect(html).toContain("Du wirst als Admin eingeladen");
      expect(html).toMatch(/<a class="button ghost" href="\/auth\/oidc\/start\?invite=/);
    });

    it("shows a used, an unknown and an expired token without a provider link", async () => {
      const used = (await createInviteToken("organiser")).token;
      await markUsed(used);
      const expired = (await createInviteToken("organiser")).token;
      await markExpired(expired);
      const cases = [
        [used, "Diese Einladung wurde schon benutzt."],
        ["AAAAAAAAAAAAAAAAAAAAAA", "Diese Einladung wurde schon benutzt."],
        [expired, "Diese Einladung ist abgelaufen."],
      ] as const;
      for (const [token, text] of cases) {
        const { status, html } = await page(testEnv, token);
        expect(status).toBe(404);
        expect(html).toContain(text);
        expect(html).not.toContain(PROVIDER_CARD);
        expect(html).not.toContain(PROVIDER_LINK);
        expect(html).not.toContain(FORM);
        expect(html).not.toContain("auth.js");
      }
    });
  });

  describe("with the provider on and the group gate off", () => {
    beforeEach(() => useProvider());

    it("shows an organiser invite as the form and the ghost provider button", async () => {
      const { token } = await createInviteToken("organiser");
      const { html } = await page(testEnv, token);
      expect(html).toContain(FORM);
      expect(html).toMatch(/<a class="button ghost" href="\/auth\/oidc\/start\?invite=/);
    });

    it("shows a used token without a provider link", async () => {
      const { token } = await createInviteToken("organiser");
      await markUsed(token);
      const { status, html } = await page(testEnv, token);
      expect(status).toBe(404);
      expect(html).not.toContain(PROVIDER_CARD);
      expect(html).not.toContain(PROVIDER_LINK);
    });
  });

  it("shows a valid invite as the passkey form alone while the provider is off", async () => {
    const { token } = await createInviteToken("organiser", env);
    const { status, html } = await page(env, token);
    expect(status).toBe(200);
    expect(html).toContain(FORM);
    expect(html).toContain("Du wirst als Veranstalter eingeladen");
    expect(html).not.toContain("data-oidc");
    expect(html).not.toContain(PROVIDER_LINK);
  });
});
