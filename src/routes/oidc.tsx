import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { randomId, sameSecret, sha256Hex } from "../auth/crypto";
import {
  accountLabelOf,
  checkDomain,
  consumeState,
  displayNameOf,
  exchangeCode,
  type IdTokenClaims,
  oidcConfig,
  OidcError,
  startFlow,
  STATE_TTL_SECONDS,
  verifyIdToken,
} from "../auth/oidc";
import { readSession, SESSION_COOKIE } from "../auth/session";
import { relyingParty } from "../auth/webauthn";
import { type AppEnv, sameOriginRequest } from "../http";
import { format, isLocale, type Locale, messagesFor } from "../i18n";
import { Document, notFound, pageContext, type PageContext, renderPage } from "../pages/layout";
import { findInvite, signIn } from "./auth";

/**
 * Browser routes of the OIDC sign-in: `/auth/oidc/start` redirects to the provider with a server
 * 302 (the CSP allows forms to post to this site only), `/auth/oidc/callback` checks the answer
 * and ends in the same `signIn()` as a passkey login. Both answer 404 while OIDC is not set up.
 *
 * Three purposes:
 * - login: an account that is linked already signs in. Nobody is created.
 * - invite: an open invite creates the user and links the account. The invite decides the role.
 * - link: a signed-in user links an account from the account page.
 */
export const oidc = new Hono<AppEnv>();

/** Holds the `state` of the running sign-in, so a callback only works in the browser that started it. */
export const OIDC_COOKIE = "__Host-turnierwand_oidc";

const INVITE_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

/** The callback address the provider must know. PUBLIC_URL decides, as for passkeys. */
const redirectUri = (c: Context<AppEnv>): string =>
  `${relyingParty(c.env, c.req.raw).origin}/auth/oidc/callback`;

/** A path on this site for after the sign-in, or null. Same rules as `safeNextPath` in policy.js. */
export function safeNextPath(next: string | undefined, origin: string): string | null {
  if (!next || next.length > 512) return null;
  let url: URL;
  let decoded: string;
  try {
    url = new URL(next, origin);
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (url.pathname.startsWith("//") || decoded.startsWith("//") || decoded.includes("\\")) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

const withLocale = (path: string, locale: Locale): string =>
  locale === "de" ? path : `${path}${path.includes("?") ? "&" : "?"}lang=en`;

/** The page context of the language the sign-in started in. */
function contextFor(locale: Locale): PageContext {
  return {
    locale,
    t: messagesFor(locale).ui,
    f: (template, values) => format(locale, template, values),
  };
}

/** A friendly error page. The reason is a short technical hint for the operator, never token data. */
function errorPage(
  c: Context<AppEnv>,
  ctx: PageContext,
  error: OidcError,
  back: { path: string; label: string },
): Response | Promise<Response> {
  const o = ctx.t.oidc;
  const status = error.code === "unavailable" ? 502 : error.code === "stateInvalid" ? 400 : 403;
  // The code and reason are fixed strings of this module; nothing from the provider's answer.
  console.warn("oidc sign-in refused", error.code, error.reason);
  return renderPage(
    c,
    <Document ctx={ctx} title={o.errorTitle}>
      <main id="main" class="page narrow">
        <h1>{o.errorTitle}</h1>
        <div class="card">
          <p data-oidc-error={error.code}>{o[error.code]}</p>
          <p class="hint">
            {o.reason}{" "}
            <span class="mono" data-oidc-reason>
              {error.reason}
            </span>
          </p>
          <p>
            <a class="button ghost" href={withLocale(back.path, ctx.locale)}>
              {back.label}
            </a>
          </p>
        </div>
      </main>
    </Document>,
    { status },
  );
}

const cookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
} as const;

oidc.get("/start", async (c) => {
  const config = oidcConfig(c.env);
  const ctx = pageContext(c);
  if (!config) return notFound(c, ctx);
  c.header("Cache-Control", "no-store");
  const back = { path: "/login", label: ctx.t.oidc.backToLogin };
  // Only this site's own pages start a sign-in. A link from another site could otherwise start
  // an invite or a link flow in a signed-in browser.
  if (!sameOriginRequest(c.req.raw, c.env.PUBLIC_URL)) {
    return errorPage(c, ctx, new OidcError("crossSite", "sec-fetch-site"), back);
  }
  const origin = relyingParty(c.env, c.req.raw).origin;
  const invite = c.req.query("invite");
  const link = c.req.query("link") === "1";
  let purpose: "login" | "invite" | "link" = "login";
  let inviteHash: string | undefined;
  let userId: string | undefined;
  let nextPath: string | null = null;
  if (invite !== undefined) {
    if (!INVITE_TOKEN.test(invite) || !(await findInvite(c.env, invite))) {
      return errorPage(c, ctx, new OidcError("inviteInvalid", "invite"), back);
    }
    purpose = "invite";
    inviteHash = await sha256Hex(invite);
  } else if (link) {
    const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
    if (!user) return c.redirect(withLocale("/login?next=%2Fadmin%2Faccount", ctx.locale), 302);
    purpose = "link";
    userId = user.userId;
  } else {
    nextPath = safeNextPath(c.req.query("next"), origin);
  }
  let started;
  try {
    started = await startFlow(c.env, config, {
      purpose,
      ...(inviteHash ? { inviteHash } : {}),
      ...(userId ? { userId } : {}),
      nextPath,
      locale: ctx.locale,
      redirectUri: redirectUri(c),
    });
  } catch (error) {
    if (error instanceof OidcError) return errorPage(c, ctx, error, back);
    throw error;
  }
  setCookie(c, OIDC_COOKIE, started.state, { ...cookieOptions, maxAge: STATE_TTL_SECONDS });
  return c.redirect(started.url, 302);
});

/** Error reasons the provider sends are short ASCII codes; anything else is cut. */
const providerReason = (value: string): string =>
  value.replace(/[^a-z_]/gi, "").slice(0, 40) || "error";

oidc.get("/callback", async (c) => {
  const config = oidcConfig(c.env);
  if (!config) return notFound(c, pageContext(c));
  c.header("Cache-Control", "no-store");
  const state = c.req.query("state") ?? "";
  const cookieState = getCookie(c, OIDC_COOKIE) ?? "";
  deleteCookie(c, OIDC_COOKIE, { path: "/", secure: true });
  let ctx = pageContext(c);
  let back = { path: "/login", label: ctx.t.oidc.backToLogin };
  if (!state || !cookieState || !(await sameSecret(state, cookieState))) {
    return errorPage(c, ctx, new OidcError("stateInvalid", "browser"), back);
  }
  const row = await consumeState(c.env, state);
  if (!row) return errorPage(c, ctx, new OidcError("stateInvalid", "state"), back);
  ctx = contextFor(isLocale(row.locale) ? row.locale : "de");
  back = { path: "/login", label: ctx.t.oidc.backToLogin };
  if (row.purpose === "link") back = { path: "/admin/account", label: ctx.t.oidc.backToAccount };

  try {
    const providerError = c.req.query("error");
    if (providerError !== undefined) {
      throw new OidcError("providerDenied", providerReason(providerError));
    }
    const code = c.req.query("code");
    if (!code) throw new OidcError("providerDenied", "no code");
    const idToken = await exchangeCode(config, code, row.code_verifier, redirectUri(c));
    const claims = await verifyIdToken(config, idToken, row.nonce);
    checkDomain(config, claims);
    if (row.purpose === "login") return await finishLogin(c, claims, row.next_path, ctx.locale);
    if (row.purpose === "invite") return await finishInvite(c, claims, row.invite_hash, ctx.locale);
    return await finishLink(c, claims, row.user_id, ctx.locale);
  } catch (error) {
    if (error instanceof OidcError) return errorPage(c, ctx, error, back);
    throw error;
  }
});

interface IdentityRow {
  id: string;
  user_id: string;
}

const findIdentity = (env: Env, claims: IdTokenClaims): Promise<IdentityRow | null> =>
  env.DB.prepare(
    `SELECT i.id, i.user_id FROM oidc_identities i JOIN users u ON u.id = i.user_id
     WHERE i.issuer = ? AND i.subject = ?`,
  )
    .bind(claims.iss, claims.sub)
    .first<IdentityRow>();

async function finishLogin(
  c: Context<AppEnv>,
  claims: IdTokenClaims,
  nextPath: string | null,
  locale: Locale,
): Promise<Response> {
  const identity = await findIdentity(c.env, claims);
  if (!identity) throw new OidcError("noAccount", "not linked");
  await c.env.DB.prepare(
    "UPDATE oidc_identities SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  )
    .bind(identity.id)
    .run();
  await signIn(c, identity.user_id);
  return c.redirect(nextPath ?? withLocale("/admin", locale), 302);
}

async function finishInvite(
  c: Context<AppEnv>,
  claims: IdTokenClaims,
  inviteHash: string | null,
  locale: Locale,
): Promise<Response> {
  if (!inviteHash) throw new OidcError("inviteInvalid", "invite");
  if (await findIdentity(c.env, claims)) throw new OidcError("identityLinked", "linked");
  const db = c.env.DB;
  const userId = randomId();
  const now = Math.floor(Date.now() / 1000);
  // One transaction, as for a passkey invite: the user, the linked account and the use of the
  // invite. Each statement depends on the one before, so a used invite or an account that got
  // linked in the meantime changes nothing and leaves the invite open.
  let results: D1Result[];
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, org_id, display_name, role)
           SELECT ?, org_id, ?, role FROM invites
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .bind(userId, displayNameOf(claims), inviteHash, now),
      db
        .prepare(
          `INSERT INTO oidc_identities (id, issuer, subject, user_id, email, last_used_at)
           SELECT ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
        )
        .bind(randomId(), claims.iss, claims.sub, userId, accountLabelOf(claims), userId),
      db
        .prepare(
          `UPDATE invites SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), used_by = ?
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
             AND EXISTS (SELECT 1 FROM users WHERE id = ?)
           RETURNING org_id`,
        )
        .bind(userId, inviteHash, now, userId),
    ]);
  } catch {
    // The unique (issuer, subject) refused the link: a parallel sign-in linked it first.
    throw new OidcError("identityLinked", "linked");
  }
  const used = (results[2]?.results as { org_id: string }[] | undefined)?.[0];
  if (!used || results[0]?.meta.changes !== 1) throw new OidcError("inviteInvalid", "invite");
  await signIn(c, userId);
  return c.redirect(withLocale("/admin", locale), 302);
}

async function finishLink(
  c: Context<AppEnv>,
  claims: IdTokenClaims,
  userId: string | null,
  locale: Locale,
): Promise<Response> {
  // The browser must still hold the session that started the link.
  const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (!user || !userId || user.userId !== userId) {
    throw new OidcError("linkSignedOut", "session");
  }
  const existing = await findIdentity(c.env, claims);
  if (existing && existing.user_id !== user.userId) throw new OidcError("identityLinked", "linked");
  if (!existing) {
    try {
      await c.env.DB.prepare(
        `INSERT INTO oidc_identities (id, issuer, subject, user_id, email) VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(randomId(), claims.iss, claims.sub, user.userId, accountLabelOf(claims))
        .run();
    } catch {
      throw new OidcError("identityLinked", "linked");
    }
  }
  return c.redirect(withLocale("/admin/account?linked=1", locale), 302);
}
