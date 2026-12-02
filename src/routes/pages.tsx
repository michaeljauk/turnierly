import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { sha256Hex } from "../auth/crypto";
import { groupGoverned, inviteNeedsOidc, oidcConfig } from "../auth/oidc";
import { readSession, recentSignIn, SESSION_COOKIE, type SessionUser } from "../auth/session";
import { fieldOf } from "../../public/js/helper-view.js";
import { type AppEnv, room } from "../http";
import { BUDGETS, dayOf, type Metric, readPercentiles, readTargets, SHOWN_DAYS } from "../vitals";
import {
  Document,
  formatDate,
  helperLinkEnded,
  notFound,
  type PageContext,
  pageContext,
  renderPage,
} from "../pages/layout";
import { Lockup } from "../pages/brand";
import { HomeBoard } from "../pages/home-board";
import { dateIn, DEFAULT_TIME_ZONE } from "../pages/today";

/**
 * Server-rendered pages. Each page is a frame plus the room's snapshot as JSON; the modules in
 * `public/js/` render the plan in the browser and keep it live over the WebSocket.
 */
export const pages = new Hono<AppEnv>();

const HELPER_TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** Path and query of the request, for the language switch. */
const pathOf = (c: Context<AppEnv>): string => {
  const url = new URL(c.req.url);
  return `${url.pathname}${url.search}`;
};

/** A link inside the site that keeps the language and the colour preview. */
const href = (ctx: PageContext, path: string): string => {
  const extra = [ctx.locale === "de" ? "" : "lang=en", ctx.preview].filter(Boolean).join("&");
  return extra ? `${path}${path.includes("?") ? "&" : "?"}${extra}` : path;
};

function Brand(props: { ctx: PageContext; to: string }) {
  return (
    <a class="brand" href={href(props.ctx, props.to)}>
      <Lockup />
    </a>
  );
}

function OrganiserBar(props: { ctx: PageContext; user: SessionUser }) {
  const { ctx, user } = props;
  return (
    <header class="topbar" data-role={user.role}>
      <div class="topbar-inner">
        <Brand ctx={ctx} to="/admin" />
        <span class="topbar-user">{ctx.f(ctx.t.auth.signedInAs, { name: user.displayName })}</span>
        <span class="topbar-actions">
          <a class="button ghost" href={href(ctx, "/admin/account")}>
            {ctx.t.account.link}
          </a>
          {/* The command palette (public/js/palette.js); the button shows that it exists. */}
          <button
            type="button"
            class="button ghost"
            data-action="palette"
            aria-keyshortcuts="Control+K Meta+K"
            aria-haspopup="dialog"
          >
            {ctx.t.palette.title}
          </button>
          <button type="button" class="button ghost" data-action="logout">
            {ctx.t.auth.logout}
          </button>
        </span>
      </div>
    </header>
  );
}

/** The signed-in organiser, or a redirect to the login page. */
async function organiser(c: Context<AppEnv>): Promise<SessionUser | Response> {
  const user = await readSession(c.env, getCookie(c, SESSION_COOKIE));
  if (user) return user;
  const next = encodeURIComponent(pathOf(c));
  const lang = c.req.query("lang") === "en" ? "&lang=en" : "";
  return c.redirect(`/login?next=${next}${lang}`, 302);
}

/** True once the first admin exists. */
async function setupIsDone(env: Env): Promise<boolean> {
  return (await env.DB.prepare("SELECT 1 AS done FROM setup WHERE id = 1").first()) !== null;
}

pages.get("/", async (c) => {
  const ctx = pageContext(c);
  const setupOpen = !(await setupIsDone(c.env));
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title="turnierwand"
      script="site.js"
      route="/"
      bodyClass="home"
      langSwitch
      path={pathOf(c)}
    >
      <header class="home-top">
        <Brand ctx={ctx} to="/" />
      </header>
      <main id="main" class="landing">
        <HomeBoard ctx={ctx} />
        <div class="home-copy">
          <h1>{ctx.t.home.headline}</h1>
          <div class="home-side">
            <p class="lead">{ctx.t.home.intro}</p>
            <p class="actions">
              <a class="button" href={href(ctx, "/login")}>
                {ctx.t.home.organiserLogin}
              </a>
              {setupOpen ? (
                <a class="button ghost" href={href(ctx, "/setup")}>
                  {ctx.t.home.setupLink}
                </a>
              ) : null}
            </p>
            {setupOpen ? null : <p class="hint">{ctx.t.home.parentsLine}</p>}
          </div>
        </div>
      </main>
    </Document>,
    { cache: "no-cache" },
  );
});

pages.get("/setup", async (c) => {
  const ctx = pageContext(c);
  const open = Boolean(c.env.SETUP_TOKEN) && !(await setupIsDone(c.env));
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={ctx.t.auth.setupTitle}
      script="auth.js"
      route="/setup"
      langSwitch
      path={pathOf(c)}
    >
      <main id="main" class="page narrow auth">
        <div class="auth-panel">
          <Brand ctx={ctx} to="/" />
          <h1>{ctx.t.auth.setupTitle}</h1>
          {open ? (
            <form class="card form" data-auth="setup">
              <p>{ctx.t.auth.setupIntro}</p>
              <label>
                {ctx.t.auth.setupToken}
                <input name="token" type="password" required autocomplete="off" />
              </label>
              <label>
                {ctx.t.auth.displayName}
                <input name="displayName" required maxlength={80} autocomplete="name" />
              </label>
              <label>
                {ctx.t.auth.orgName}
                <input name="orgName" required maxlength={120} />
              </label>
              <button class="button" type="submit">
                {ctx.t.auth.setupSubmit}
              </button>
              <p class="form-status" role="status" aria-live="polite" />
            </form>
          ) : (
            <p class="card">
              {ctx.t.auth.setupClosed} <a href={href(ctx, "/login")}>{ctx.t.auth.loginTitle}</a>
            </p>
          )}
        </div>
        <HomeBoard ctx={ctx} sample />
      </main>
    </Document>,
  );
});

/** The OIDC button text: OIDC_LABEL, or the default of the page language. */
const oidcButton = (ctx: PageContext, label: string | null): string =>
  label ?? ctx.t.auth.oidcSubmit;

pages.get("/login", (c) => {
  const ctx = pageContext(c);
  const oidc = oidcConfig(c.env);
  const next = c.req.query("next");
  const startQuery = new URLSearchParams();
  if (next) startQuery.set("next", next);
  // "Sign in again" asks the provider for a fresh authentication too.
  if (c.req.query("reauth") === "1") startQuery.set("reauth", "1");
  const oidcStart = `/auth/oidc/start${startQuery.size > 0 ? `?${startQuery.toString()}` : ""}`;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={ctx.t.auth.loginTitle}
      script="auth.js"
      route="/login"
      langSwitch
      path={pathOf(c)}
    >
      <main id="main" class="page narrow auth">
        <div class="auth-panel">
          <Brand ctx={ctx} to="/" />
          <h1>{ctx.t.auth.loginTitle}</h1>
          {c.req.query("reauth") === "1" ? (
            <p class="notice" data-kind="ok" role="status">
              {ctx.t.auth.reauthNotice}
            </p>
          ) : null}
          <form class="card form" data-auth="login">
            <p>{ctx.t.auth.loginIntro}</p>
            <button class="button" type="submit">
              {ctx.t.auth.loginSubmit}
            </button>
            <p class="form-status" role="status" aria-live="polite" />
          </form>
          {oidc ? (
            <div class="card form" data-oidc="login">
              <p>{ctx.t.auth.oidcIntro}</p>
              <a class="button ghost" href={href(ctx, oidcStart)}>
                {oidcButton(ctx, oidc.label)}
              </a>
            </div>
          ) : null}
        </div>
        <HomeBoard ctx={ctx} sample />
      </main>
    </Document>,
  );
});

type InviteState =
  | { kind: "valid"; role: SessionUser["role"] }
  | { kind: "used" }
  | { kind: "expired" };

/**
 * What an invite link can do right now. An unknown token and a used one are the same answer, and
 * every token takes the same single query, so the page does not say which tokens exist.
 */
async function inviteState(env: Env, token: string): Promise<InviteState> {
  const row = await env.DB.prepare(
    "SELECT role, used_at, expires_at FROM invites WHERE token_hash = ?",
  )
    .bind(await sha256Hex(token))
    .first<{ role: SessionUser["role"]; used_at: string | null; expires_at: number }>();
  if (!row || row.used_at !== null) return { kind: "used" };
  if (row.expires_at <= Math.floor(Date.now() / 1000)) return { kind: "expired" };
  return { kind: "valid", role: row.role };
}

pages.get("/invite/:token", async (c) => {
  const ctx = pageContext(c);
  const oidc = oidcConfig(c.env);
  const token = c.req.param("token");
  const state = await inviteState(c.env, token);
  const t = ctx.t.auth;
  // With the group gate on, an organiser invite is accepted through the provider only.
  const oidcOnly = state.kind === "valid" && inviteNeedsOidc(c.env, state.role);
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.inviteTitle}
      {...(state.kind === "valid" ? { script: "auth.js" } : {})}
      route="/invite/:token"
      langSwitch
      path={pathOf(c)}
    >
      <main id="main" class="page narrow auth">
        <div class="auth-panel">
          <Brand ctx={ctx} to="/" />
          <h1>{t.inviteTitle}</h1>
          {state.kind === "valid" ? (
            <>
              {oidcOnly ? null : (
                <form class="card form" data-auth="invite">
                  <p>{state.role === "admin" ? t.inviteRoleAdmin : t.inviteRoleOrganiser}</p>
                  <p>{t.inviteIntro}</p>
                  <label>
                    {t.displayName}
                    <input name="displayName" required maxlength={80} autocomplete="name" />
                  </label>
                  <button class="button" type="submit">
                    {t.inviteSubmit}
                  </button>
                  <p class="form-status" role="status" aria-live="polite" />
                </form>
              )}
              {oidc ? (
                <div class="card form" data-oidc="invite">
                  {oidcOnly ? <p>{t.inviteRoleOrganiser}</p> : null}
                  <p>{oidcOnly ? t.oidcInviteOnlyIntro : t.oidcInviteIntro}</p>
                  <a
                    class={oidcOnly ? "button" : "button ghost"}
                    href={href(ctx, `/auth/oidc/start?invite=${encodeURIComponent(token)}`)}
                  >
                    {oidcButton(ctx, oidc.label)}
                  </a>
                </div>
              ) : null}
            </>
          ) : (
            <p class="card">{state.kind === "expired" ? t.inviteExpired : t.inviteUsed}</p>
          )}
        </div>
        <HomeBoard ctx={ctx} sample />
      </main>
    </Document>,
    { status: state.kind === "valid" ? 200 : 404 },
  );
});

interface LinkedAccount {
  id: string;
  issuer: string;
  subject: string;
  email: string | null;
  created_at: string;
}

/**
 * The label of a linked or pending account: its verified address, or "address not verified"
 * with the start of the subject, so a user cannot pass off an unverified address as theirs.
 */
const accountLabel = (ctx: PageContext, a: { email: string | null; subject: string }): string =>
  a.email ?? `${ctx.t.account.unverifiedAccount} (${a.subject.slice(0, 8)})`;

/** Host of an issuer URL, for the account list. */
const issuerHost = (issuer: string): string => {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
};

/** Sign-in methods of the signed-in user: passkeys and linked organisation accounts. */
pages.get("/admin/account", async (c) => {
  const user = await organiser(c);
  if (user instanceof Response) return user;
  const ctx = pageContext(c);
  const t = ctx.t.account;
  const oidc = oidcConfig(c.env);
  const passkeys = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM passkey_credentials WHERE user_id = ?",
  )
    .bind(user.userId)
    .first<{ n: number }>();
  const passkeyCount = passkeys?.n ?? 0;
  // While OIDC is off the page does not touch the OIDC tables: it works without migration 0004.
  const linked = oidc
    ? (
        await c.env.DB.prepare(
          `SELECT id, issuer, subject, email, created_at FROM oidc_identities
           WHERE user_id = ? ORDER BY created_at`,
        )
          .bind(user.userId)
          .all<LinkedAccount>()
      ).results
    : [];
  // Only accounts of the configured issuer still sign in.
  const active = (a: LinkedAccount): boolean =>
    oidc !== null && a.issuer.replace(/\/+$/, "") === oidc.issuer;
  const activeCount = linked.filter(active).length;
  // While the group gate governs the user, passkeys do not sign in and none can be added.
  const governed = await groupGoverned(c.env, user.userId);
  const workingPasskeys = governed ? 0 : passkeyCount;
  /** True if removing this account would leave no way to sign in that works now. */
  const isLast = (a: LinkedAccount): boolean =>
    workingPasskeys + activeCount - (active(a) ? 1 : 0) < 1;
  const recent = recentSignIn(user);
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.title}
      script="account.js"
      styles={["/css/palette.css"]}
      route="/admin/account"
      langSwitch
      path={pathOf(c)}
    >
      <OrganiserBar ctx={ctx} user={user} />
      <main id="main" class="page narrow">
        <p class="crumbs">
          <a href={href(ctx, "/admin")}>{ctx.t.admin.allTournaments}</a>
        </p>
        <h1>{t.title}</h1>
        {c.req.query("linked") === "1" ? (
          <p class="notice" data-kind="ok" role="status">
            {t.linked}
          </p>
        ) : null}
        {c.req.query("added") === "1" ? (
          <p class="notice" data-kind="ok" role="status">
            {t.passkeyAdded}
          </p>
        ) : null}
        <div class="notice" data-slot="notice" role="alert" hidden />
        <section class="card" aria-labelledby="passkeys-title">
          <h2 id="passkeys-title">{t.methods}</h2>
          <p data-slot="passkeys">{ctx.f(t.passkeys, { n: passkeyCount })}</p>
          {governed ? (
            <p class="hint" data-slot="passkeys-off">
              {t.passkeysOff}
            </p>
          ) : null}
          {recent && !governed ? (
            <p>
              <button type="button" class="button ghost" data-action="add-passkey">
                {t.addPasskey}
              </button>
            </p>
          ) : null}
          {oidc ? (
            <>
              <h3>{t.organisationAccounts}</h3>
              {linked.length === 0 ? (
                <p class="muted">{t.noAccounts}</p>
              ) : (
                <ul class="account-list">
                  {linked.map((a) => (
                    <li data-account={a.id} data-active={active(a) ? "true" : "false"}>
                      <span>
                        <strong>{accountLabel(ctx, a)}</strong>
                        <span class="hint"> {issuerHost(a.issuer)}</span>
                        {active(a) ? null : <span class="hint"> ({t.inactiveAccount})</span>}
                      </span>
                      <button
                        type="button"
                        class="button ghost small"
                        data-action="unlink"
                        data-id={a.id}
                        disabled={isLast(a) || !recent}
                      >
                        {t.unlink}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {linked.some(isLast) ? <p class="hint">{t.lastMethodHint}</p> : null}
              {recent ? (
                <p>
                  <a class="button ghost" href={href(ctx, "/auth/oidc/start?link=1")}>
                    {t.linkAccount}
                  </a>
                </p>
              ) : null}
            </>
          ) : null}
          {recent ? null : (
            <p class="hint" data-slot="reauth">
              {t.reauthHint}{" "}
              <a href={href(ctx, "/login?next=%2Fadmin%2Faccount&reauth=1")}>{t.reauthLink}</a>
            </p>
          )}
        </section>
      </main>
    </Document>,
  );
});

/** Confirmation of a pending link: the user sees which account the provider sent back. */
pages.get("/admin/account/link/:id", async (c) => {
  const user = await organiser(c);
  if (user instanceof Response) return user;
  const ctx = pageContext(c);
  if (!oidcConfig(c.env)) return notFound(c, ctx);
  const pending = await c.env.DB.prepare(
    `SELECT id, issuer, subject, email FROM oidc_pending_links
     WHERE id = ? AND session_id = ? AND user_id = ? AND expires_at > ?`,
  )
    .bind(c.req.param("id"), user.sessionId, user.userId, Math.floor(Date.now() / 1000))
    .first<{ id: string; issuer: string; subject: string; email: string | null }>();
  if (!pending) return notFound(c, ctx);
  const t = ctx.t.account;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.confirmTitle}
      script="account.js"
      styles={["/css/palette.css"]}
      route="/admin/account/link/:id"
      langSwitch
      path={pathOf(c)}
    >
      <OrganiserBar ctx={ctx} user={user} />
      <main id="main" class="page narrow">
        <h1>{t.confirmTitle}</h1>
        <div class="notice" data-slot="notice" role="alert" hidden />
        <section class="card form" data-pending={pending.id}>
          <p>
            {ctx.f(t.confirmText, {
              account: accountLabel(ctx, pending),
              host: issuerHost(pending.issuer),
              name: user.displayName,
            })}
          </p>
          <p class="hint">{t.confirmHint}</p>
          <div class="form-actions">
            <button type="button" class="button" data-action="confirm-link" data-id={pending.id}>
              {t.confirm}
            </button>
            <a class="button ghost" href={href(ctx, "/admin/account")}>
              {ctx.t.common.cancel}
            </a>
          </div>
        </section>
      </main>
    </Document>,
  );
});

interface TournamentRow {
  slug: string;
  name: string;
  date: string;
  venue: string | null;
  visibility: "draft" | "public";
}

pages.get("/admin", async (c) => {
  const user = await organiser(c);
  if (user instanceof Response) return user;
  const ctx = pageContext(c);
  const rows = await c.env.DB.prepare(
    `SELECT slug, name, starts_on AS date, venue, visibility FROM tournaments
     WHERE org_id = ? ORDER BY starts_on DESC, slug`,
  )
    .bind(user.orgId)
    .all<TournamentRow>();
  const t = ctx.t.admin;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.title}
      script="admin-list.js"
      route="/admin"
      styles={["/css/palette.css"]}
      langSwitch
      path={pathOf(c)}
    >
      <OrganiserBar ctx={ctx} user={user} />
      <main id="main" class="page">
        <h1>{t.title}</h1>
        {rows.results.length === 0 ? (
          <p class="muted">{t.empty}</p>
        ) : (
          <ul class="tournament-cards">
            {rows.results.map((r) => (
              <li class="card">
                <div class="card-head">
                  <h2>{r.name}</h2>
                  <span class={`badge ${r.visibility}`}>
                    {r.visibility === "public" ? t.public : t.draft}
                  </span>
                </div>
                <p class="muted">
                  {formatDate(ctx.locale, r.date)}
                  {r.venue ? ` · ${r.venue}` : ""}
                </p>
                <a
                  class="button ghost"
                  href={href(ctx, `/admin/t/${r.slug}`)}
                  aria-label={ctx.f(t.openNamed, { name: r.name })}
                >
                  {t.open}
                </a>
              </li>
            ))}
          </ul>
        )}
        <details class="new-tournament" open={rows.results.length === 0}>
          <summary class="button">{t.newButton}</summary>
          <section class="card form" aria-labelledby="new-title">
            <h2 id="new-title">{t.newTitle}</h2>
            <form
              data-form="create"
              class="grid-form"
              data-time-zone={DEFAULT_TIME_ZONE}
              novalidate
            >
              <label>
                {t.name}
                <input name="name" required maxlength={120} autocomplete="off" />
              </label>
              <div class="slug-field">
                <p class="slug-preview" data-slot="slug-preview" />
                <button type="button" class="link-button" data-action="slug-change">
                  {t.slugChange}
                </button>
                <label class="slug-input" hidden>
                  {t.slug}
                  <input name="slug" maxlength={64} autocomplete="off" spellcheck={false} />
                </label>
                <p class="field-error" data-slot="slug-problem" role="alert" />
              </div>
              <label>
                {t.date}
                <input name="date" type="date" required value={dateIn(DEFAULT_TIME_ZONE)} />
                <span class="field-error" data-slot="date-problem" role="alert" />
              </label>
              <label>
                {t.startTime}
                <input name="time" type="time" required value="09:00" />
                <span class="field-error" data-slot="time-problem" role="alert" />
              </label>
              <label>
                {t.venue}
                <input name="venue" maxlength={120} />
              </label>
              <div class="form-actions">
                <button class="button" type="submit">
                  {t.create}
                </button>
                <p class="form-status" role="status" aria-live="polite" />
              </div>
            </form>
          </section>
        </details>
        {user.role === "admin" ? (
          <section class="card form" aria-labelledby="invite-title">
            <h2 id="invite-title">{t.inviteTitle}</h2>
            <form data-form="invite" class="grid-form">
              <label>
                {t.inviteRole}
                <select name="role">
                  <option value="organiser">{t.roleOrganiser}</option>
                  <option value="admin">{t.roleAdmin}</option>
                </select>
              </label>
              <div class="form-actions">
                <button class="button ghost" type="submit">
                  {t.inviteCreate}
                </button>
                <p class="hint">{t.inviteHint}</p>
                <p class="form-status" role="status" aria-live="polite" />
              </div>
            </form>
          </section>
        ) : null}
        {user.role === "admin" ? (
          <p class="links">
            <a href={href(ctx, "/admin/speed")}>{ctx.t.speed.link}</a>
          </p>
        ) : null}
      </main>
    </Document>,
  );
});

/** "180 ms", or "0.05" for the layout shift (stored times 1000). */
const metricValue = (metric: Metric, value: number): string =>
  metric === "CLS" ? (value / 1000).toFixed(2) : `${value} ms`;

/** The speed metrics of the pages against the budgets (src/vitals.ts). Admins only. */
pages.get("/admin/speed", async (c) => {
  const user = await organiser(c);
  if (user instanceof Response) return user;
  const ctx = pageContext(c);
  if (user.role !== "admin") return notFound(c, ctx);
  const now = Date.now();
  const from = dayOf(now - (SHOWN_DAYS - 1) * 86_400_000);
  const [rows, targets] = await Promise.all([
    readPercentiles(c.env.DB, from),
    readTargets(c.env.DB, from),
  ]);
  const t = ctx.t.speed;
  const metricName = (m: Metric): string => t[`metric${m}`];
  const verdict = (ok: boolean) => (
    <span class={`badge ${ok ? "within" : "over"}`}>{ok ? t.withinBudget : t.overBudget}</span>
  );
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.title}
      script="admin-list.js"
      route="/admin/speed"
      styles={["/css/palette.css"]}
      langSwitch
      path={pathOf(c)}
    >
      <OrganiserBar ctx={ctx} user={user} />
      <main id="main" class="page">
        <p class="crumbs">
          <a href={href(ctx, "/admin")}>{ctx.t.admin.allTournaments}</a>
        </p>
        <h1>{t.title}</h1>
        <p class="hint">{ctx.f(t.intro, { days: SHOWN_DAYS })}</p>
        {rows.length === 0 ? (
          <p class="muted">{t.empty}</p>
        ) : (
          <div class="table-wrap card">
            <table class="data" data-slot="speed">
              <thead>
                <tr>
                  <th scope="col">{t.route}</th>
                  <th scope="col">{t.metric}</th>
                  <th scope="col">{t.samples}</th>
                  <th scope="col">p75</th>
                  <th scope="col">p90</th>
                  <th scope="col">{t.budget}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const budget = BUDGETS[r.metric];
                  const ok =
                    r.p75 <= budget.p75 && (budget.p90 === undefined || r.p90 <= budget.p90);
                  return (
                    <tr data-route={r.route} data-metric={r.metric}>
                      <td class="mono">{r.route}</td>
                      <td>{metricName(r.metric)}</td>
                      <td>{r.n}</td>
                      <td>{`≤ ${metricValue(r.metric, r.p75)}`}</td>
                      <td>{`≤ ${metricValue(r.metric, r.p90)}`}</td>
                      <td>
                        {`p75 ≤ ${metricValue(r.metric, budget.p75)}`}
                        {budget.p90 === undefined
                          ? ""
                          : `, p90 ≤ ${metricValue(r.metric, budget.p90)}`}{" "}
                        {verdict(ok)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {targets.length === 0 ? null : (
          <section class="card" aria-labelledby="targets-title">
            <h2 id="targets-title">{t.targets}</h2>
            <div class="table-wrap">
              <table class="data">
                <thead>
                  <tr>
                    <th scope="col">{t.route}</th>
                    <th scope="col">{t.metric}</th>
                    <th scope="col">{t.target}</th>
                    <th scope="col">{t.samples}</th>
                    <th scope="col">{t.worst}</th>
                  </tr>
                </thead>
                <tbody>
                  {targets.map((x) => (
                    <tr>
                      <td class="mono">{x.route}</td>
                      <td>{metricName(x.metric)}</td>
                      <td class="mono">{x.target}</td>
                      <td>{x.n}</td>
                      <td>{metricValue(x.metric, x.worst)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </Document>,
  );
});

pages.get("/admin/t/:slug", async (c) => {
  const user = await organiser(c);
  if (user instanceof Response) return user;
  const ctx = pageContext(c);
  const row = await c.env.DB.prepare(
    "SELECT id, name FROM tournaments WHERE slug = ? AND org_id = ?",
  )
    .bind(c.req.param("slug"), user.orgId)
    .first<{ id: string; name: string }>();
  if (!row) return notFound(c, ctx);
  const snapshot = await room(c.env, row.id).adminSnapshot();
  if (snapshot.status !== 200) return notFound(c, ctx);
  const s = ctx.t.steps;
  const steps = [
    ["settings", s.settings],
    ["teams", s.teams],
    ["groups", s.groups],
    ["schedule", s.schedule],
    ["finals", s.finals],
    ["helpers", s.helpers],
    ["results", s.results],
    ["decisions", s.decisions],
    ["publish", s.publish],
    ["audit", s.audit],
  ] as const;
  const requested = c.req.query("step");
  const current = steps.some(([id]) => id === requested) ? requested : "settings";
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={row.name}
      script="admin.js"
      route="/admin/t/:slug"
      styles={["/css/palette.css"]}
      data={{
        "turnierwand-snapshot": snapshot.body,
        "turnierwand-page": JSON.stringify({
          slug: c.req.param("slug"),
          role: user.role,
        }),
      }}
      langSwitch
      path={pathOf(c)}
    >
      <OrganiserBar ctx={ctx} user={user} />
      <main id="main" class="page wizard">
        <p class="crumbs">
          <a href={href(ctx, "/admin")}>{ctx.t.admin.allTournaments}</a>
        </p>
        <h1 data-slot="name">{row.name}</h1>
        <p class="status-line">
          <span data-slot="visibility" />
          <span data-slot="connection" class="connection" role="status" aria-live="polite" />
        </p>
        <nav class="steps" aria-label={s.label}>
          <ol>
            {steps.map(([id, label]) => (
              <li>
                <a
                  href={href(ctx, `/admin/t/${c.req.param("slug")}?step=${id}`)}
                  data-step={id}
                  aria-current={id === current ? "step" : undefined}
                >
                  {label}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div class="notice" data-slot="notice" role="alert" hidden />
        <section class="step card" data-slot="step" data-step-current={current} aria-live="polite">
          <p class="muted">{ctx.t.common.loading}</p>
        </section>
        <noscript>
          <p>{ctx.t.common.noScript}</p>
        </noscript>
      </main>
    </Document>,
  );
});

/** The helper page. No login: the token in the address is the access. */
pages.get("/h/:token", async (c) => {
  const ctx = pageContext(c);
  const token = c.req.param("token");
  if (!HELPER_TOKEN.test(token)) return helperLinkEnded(c, ctx);
  const link = await c.env.DB.prepare(
    "SELECT id, tournament_id FROM helper_links WHERE token_hash = ? AND revoked_at IS NULL",
  )
    .bind(await sha256Hex(token))
    .first<{ id: string; tournament_id: string }>();
  if (!link) return helperLinkEnded(c, ctx);
  const snapshot = await room(c.env, link.tournament_id).helperSnapshot(link.id);
  if (snapshot.status !== 200) return notFound(c, ctx);
  const t = ctx.t.helper;
  // A link for one field offers no choice of another field; the page shows it hidden from the start.
  const fieldLink = fieldOf(new URL(c.req.url).search) !== null;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={t.title}
      bodyClass="helper"
      script="helper.js"
      route="/h/:token"
      data={{ "turnierwand-snapshot": snapshot.body }}
      langSwitch
      path={pathOf(c)}
    >
      {/* The bar and the offline banner stay in view while the helper scrolls. */}
      <div class="helper-top">
        <header class="helper-bar">
          <div>
            <h1>{t.title}</h1>
            <p class="helper-name" data-slot="name" />
          </div>
          <p class="connection" data-slot="connection" role="status" aria-live="polite" />
        </header>
        <div class="offline-banner" data-slot="offline" role="status" hidden>
          {t.offlineBanner}
        </div>
      </div>
      <main id="main" class="page helper-main">
        <p class="hint" data-slot="intro">
          {t.intro}
        </p>
        <label class="field-filter" data-slot="field-choice" hidden={fieldLink}>
          {t.field}
          <select data-slot="field-filter">
            <option value="">{t.allFields}</option>
          </select>
        </label>
        <div class="notice" id="notice" data-slot="notice" role="alert" hidden />
        <p class="queue" data-slot="queue" role="status" aria-live="polite" hidden />
        <div class="stuck" id="stuck" data-slot="stuck" role="alert" hidden />
        <div class="stuck not-sent" id="not-sent" data-slot="not-sent" role="status" hidden />
        <div data-slot="matches">
          <p class="muted">{ctx.t.common.loading}</p>
        </div>
        <noscript>
          <p>{ctx.t.common.noScript}</p>
        </noscript>
      </main>
    </Document>,
  );
});

interface PublicRow {
  id: string;
  name: string;
  date: string;
  venue: string | null;
}

/** A public tournament and its snapshot, or null for an unknown or draft one. */
async function publicTournament(c: Context<AppEnv>) {
  const row = await c.env.DB.prepare(
    "SELECT id, name, starts_on AS date, venue FROM tournaments WHERE slug = ? AND visibility = 'public'",
  )
    .bind(c.req.param("slug"))
    .first<PublicRow>();
  if (!row) return null;
  const snapshot = await room(c.env, row.id).publicSnapshot();
  if (snapshot.status !== 200) return null;
  return { row, snapshot };
}

function TournamentHeader(props: {
  ctx: PageContext;
  row: PublicRow;
  level?: "h1" | "p";
  /** Show the turnierwand lockup in the header (TV: the hall sees no footer). */
  brand?: boolean;
}) {
  const { ctx, row } = props;
  const Title = props.level ?? "h1";
  return (
    <header class="plan-header">
      <div class="plan-title">
        <Title class="plan-name" data-slot="name">
          {row.name}
        </Title>
        <p class="plan-meta">
          <span data-slot="date">{formatDate(ctx.locale, row.date)}</span>
          {row.venue ? <span data-slot="venue">{row.venue}</span> : <span data-slot="venue" />}
        </p>
      </div>
      <div class="sponsor" data-slot="sponsor" hidden />
      <p class="connection" data-slot="connection" role="status" aria-live="polite" />
      {props.brand ? (
        <span class="plan-brand">
          <Lockup />
        </span>
      ) : null}
    </header>
  );
}

pages.get("/t/:slug", async (c) => {
  const ctx = pageContext(c);
  const found = await publicTournament(c);
  if (!found) return notFound(c, ctx);
  const { row, snapshot } = found;
  const t = ctx.t.plan;
  const hidden = snapshot.hideRanking === true;
  const slug = c.req.param("slug");
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={row.name}
      bodyClass="plan"
      script="public.js"
      route="/t/:slug"
      data={{ "turnierwand-snapshot": snapshot.body }}
      langSwitch
      path={pathOf(c)}
    >
      <main id="main" class="page">
        <TournamentHeader ctx={ctx} row={row} />
        <form class="filters" data-slot="filters" aria-label={t.filter}>
          <label>
            {t.group}
            <select name="group">
              <option value="">{t.allGroups}</option>
            </select>
          </label>
          <label>
            {t.team}
            <select name="team">
              <option value="">{t.allTeams}</option>
            </select>
          </label>
        </form>
        <div class="plan-grid">
          <section aria-labelledby="live-title" class="block block-live">
            <h2 id="live-title">{t.liveNow}</h2>
            <div data-slot="live" />
          </section>
          <section aria-labelledby="next-title" class="block block-next">
            <h2 id="next-title">{t.next}</h2>
            <div data-slot="next" />
          </section>
          <section aria-labelledby="results-title" class="block block-results">
            <h2 id="results-title">{t.results}</h2>
            <div data-slot="recent" />
          </section>
          {hidden ? (
            <section class="block block-tables" aria-labelledby="tables-title">
              <h2 id="tables-title">{t.tables}</h2>
              <p class="muted" data-slot="ranking-hidden">
                {t.rankingHidden}
              </p>
            </section>
          ) : (
            <>
              <section
                aria-labelledby="tables-title"
                class="block block-tables"
                data-section="tables"
              >
                <h2 id="tables-title">{t.tables}</h2>
                <div data-slot="tables" />
              </section>
              <section
                aria-labelledby="ranking-title"
                class="block block-ranking"
                data-section="ranking"
              >
                <h2 id="ranking-title">{t.finalRanking}</h2>
                <div data-slot="ranking" />
              </section>
            </>
          )}
          <section aria-labelledby="schedule-title" class="block block-schedule wide">
            <h2 id="schedule-title">{t.schedule}</h2>
            <div data-slot="schedule" />
          </section>
        </div>
        <aside class="block qr-block" aria-labelledby="qr-title">
          <h2 id="qr-title">{t.qrTitle}</h2>
          <div data-slot="qr" class="qr" />
          <p class="hint">{t.qrHint}</p>
          <p class="links">
            <a href={href(ctx, `/t/${slug}/tv`)}>{t.tvLink}</a>
            <a href={href(ctx, `/t/${slug}/print`)}>{t.printLink}</a>
          </p>
        </aside>
        <noscript>
          <p>{ctx.t.common.noScript}</p>
        </noscript>
      </main>
    </Document>,
    { cache: "no-cache" },
  );
});

pages.get("/t/:slug/tv", async (c) => {
  const ctx = pageContext(c);
  const found = await publicTournament(c);
  if (!found) return notFound(c, ctx);
  const { row, snapshot } = found;
  const t = ctx.t.plan;
  const full = c.req.query("ansicht") === "voll";
  const hidden = snapshot.hideRanking === true;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={row.name}
      bodyClass={`tv ${full ? "tv-full" : "tv-split"}`}
      styles={["/css/tv.css"]}
      script="tv.js"
      route="/t/:slug/tv"
      data={{ "turnierwand-snapshot": snapshot.body }}
    >
      <main id="main" class="tv-screen">
        <TournamentHeader ctx={ctx} row={row} brand />
        {full ? (
          <div class="tv-body">
            <section class="tv-panel tv-plan" aria-label={t.schedule}>
              <div data-slot="schedule" />
            </section>
          </div>
        ) : (
          <div class="tv-body">
            <section class="tv-panel tv-tables" aria-labelledby="tv-tables">
              <h2 id="tv-tables">{hidden ? t.schedule : t.tables}</h2>
              {hidden ? <div data-slot="schedule" /> : <div data-slot="tables" />}
            </section>
            <section class="tv-panel tv-side">
              <h2>{t.liveNow}</h2>
              <div data-slot="live" />
              <h2>{t.next}</h2>
              <div data-slot="next" />
              <h2>{t.results}</h2>
              <div data-slot="recent" />
            </section>
          </div>
        )}
      </main>
    </Document>,
    { cache: "no-cache" },
  );
});

pages.get("/t/:slug/print", async (c) => {
  const ctx = pageContext(c);
  const found = await publicTournament(c);
  if (!found) return notFound(c, ctx);
  const { row, snapshot } = found;
  const t = ctx.t.plan;
  const hidden = snapshot.hideRanking === true;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={`${row.name} - ${t.printTitle}`}
      bodyClass="print"
      styles={["/css/print.css"]}
      script="print.js"
      route="/t/:slug/print"
      data={{ "turnierwand-snapshot": snapshot.body }}
    >
      <main id="main" class="print-page">
        <p class="screen-only">
          <button type="button" class="button" data-action="print">
            {ctx.t.common.print}
          </button>
        </p>
        <TournamentHeader ctx={ctx} row={row} />
        <section aria-labelledby="print-schedule">
          <h2 id="print-schedule">{t.schedule}</h2>
          <div data-slot="schedule" />
        </section>
        {hidden ? null : (
          <section aria-labelledby="print-tables" data-section="tables">
            <h2 id="print-tables">{t.tables}</h2>
            <div data-slot="tables" />
          </section>
        )}
        <aside class="print-qr">
          <div data-slot="qr" class="qr" />
          <p>{t.qrHint}</p>
        </aside>
      </main>
    </Document>,
    { cache: "no-cache" },
  );
});

const EMBED_VIEWS = ["table", "matches", "next"] as const;

pages.get("/t/:slug/embed", async (c) => {
  const ctx = pageContext(c);
  const found = await publicTournament(c);
  if (!found) return notFound(c, ctx);
  const { row, snapshot } = found;
  const requested = c.req.query("view");
  const view = EMBED_VIEWS.find((v) => v === requested) ?? "matches";
  // Free text from the URL. `Document` escapes the data block; embed.js uses the value only if
  // it is a group id of the snapshot.
  const group = (c.req.query("group") ?? "").slice(0, 64);
  const hidden = snapshot.hideRanking === true;
  return renderPage(
    c,
    <Document
      ctx={ctx}
      title={row.name}
      bodyClass={`embed embed-${view}`}
      script="embed.js"
      route="/t/:slug/embed"
      data={{
        "turnierwand-snapshot": snapshot.body,
        "turnierwand-page": JSON.stringify({ view, group }),
      }}
    >
      <main id="main" class="embed-main">
        <p class="embed-title">
          <a href={href(ctx, `/t/${c.req.param("slug")}`)} target="_blank" rel="noopener">
            {row.name}
          </a>
        </p>
        {view === "table" && hidden ? (
          <p class="muted">{ctx.t.plan.rankingHidden}</p>
        ) : (
          <div data-slot="embed" />
        )}
      </main>
    </Document>,
    { frameAncestors: "*", cache: "no-cache" },
  );
});
