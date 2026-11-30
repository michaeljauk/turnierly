import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomId } from "../src/auth/crypto";
import { clearOidcCache } from "../src/auth/oidc";
import { SESSION_COOKIE } from "../src/auth/session";
import app from "../src/index.tsx";
import { OIDC_COOKIE } from "../src/routes/oidc";
import { ORIGIN, signInAs } from "./helpers/api";
import { FakeProvider } from "./helpers/oidc-provider";

const ISSUER = "https://idp.example.org/realms/fc-example";
const ENTRA_TENANT = "0f0e0d0c-0b0a-4000-8000-000000000001";
const ENTRA_ISSUER = `https://login.microsoftonline.com/${ENTRA_TENANT}/v2.0`;

type TestEnv = Env & Record<string, unknown>;

/** The test bindings plus OIDC settings. */
const withOidc = (extra: Record<string, string>): TestEnv =>
  Object.assign(Object.create(env) as TestEnv, extra);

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
  const start = await get(testEnv, `/auth/oidc/start${query}`, cookies);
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
    const invite = await (await get(env, "/invite/abc")).text();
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
    expect(await (await get(testEnv, "/invite/abc")).text()).toContain('data-oidc="invite"');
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
    const invite = await get(testEnv, "/auth/oidc/start?invite=notaninvite");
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
    const again = await get(testEnv, `/auth/oidc/start?invite=${token}`);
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
    expect(flow.callback.headers.get("location")).toBe("/admin/account?linked=1");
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

    const start = await get(testEnv, "/auth/oidc/start?link=1", session);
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
