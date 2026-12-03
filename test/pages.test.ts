import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { exports } from "cloudflare:workers";
import { command, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";

/** A request through the whole Worker that does not follow redirects. */
function call(
  path: string,
  init: { cookie?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}${path}`, {
      redirect: "manual",
      method: init.body === undefined ? "GET" : "POST",
      headers: {
        ...init.headers,
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/** The snapshot JSON a page carries for its browser module. */
function embeddedSnapshot(html: string): PublicSnapshot {
  const match = /<script type="application\/json" id="turnierwand-snapshot">(.*?)<\/script>/s.exec(
    html,
  );
  if (!match?.[1]) throw new Error("no snapshot in the page");
  return JSON.parse(match[1]) as PublicSnapshot;
}

async function page(path: string, cookie?: string) {
  const res = await call(path, cookie ? { cookie } : {});
  return { res, html: await res.text() };
}

async function adminVersion(cookie: string, slug: string): Promise<number> {
  const state = await json<AdminSnapshot>(
    await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
  );
  return state.version;
}

/** A public cup with a helper link. */
async function publicCup(slug: string) {
  const { cookie, orgId } = await signInAs();
  const { version, token } = await setUpCup(cookie, slug);
  const res = await command(cookie, slug, {
    type: "setVisibility",
    expectedVersion: version,
    visibility: "public",
  });
  expect(res.status).toBe(200);
  return { cookie, orgId, token };
}

describe("start, setup and login pages", () => {
  it("renders the start page in German and English", async () => {
    const de = await page("/");
    expect(de.res.status).toBe(200);
    expect(de.html).toContain("<!doctype html>");
    expect(de.html).toContain('lang="de"');
    expect(de.html).toContain("Anmeldung für Veranstalter");
    const en = await page("/?lang=en");
    expect(en.html).toContain('lang="en"');
    expect(en.html).toContain("Organiser login");
    expect(en.html).not.toContain("prefers-color-scheme");
  });

  it("shows the sample scoreboard full height on the start page", async () => {
    const { html } = await page("/");
    expect(html).toContain('<body class="home">');
    expect(html).toContain('<figure class="board" aria-hidden="true">');
    expect(html).toContain('class="board-cell home board-goal"');
    // The footer follows the main content, so the full-height grid puts it at the bottom.
    expect(html.indexOf('class="page-footer"')).toBeGreaterThan(html.indexOf("</main>"));
    // Placeholder teams only.
    expect(html).toContain("FC Example");
  });

  it("shows the setup form while setup is open and the login page", async () => {
    await env.DB.prepare("DELETE FROM setup").run();
    const setup = await page("/setup");
    expect(setup.res.status).toBe(200);
    expect(setup.html).toContain('data-auth="setup"');
    expect(setup.html).toContain("Einrichtungs-Token");
    const login = await page("/login?lang=en");
    expect(login.html).toContain("Sign in with passkey");
    expect(login.html).toContain('src="/v/a1b2c3d4e5f6/js/auth.js"');
  });

  it("sets a content security policy without inline scripts", async () => {
    const { res, html } = await page("/login");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    // Only data blocks and module files: no executable inline script.
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map((m) => m[1]);
    for (const attrs of inline) expect(attrs).toContain('type="application/json"');
    expect(html).not.toMatch(/\son[a-z]+="/);
    expect(html).not.toContain(" style=");
  });
});

describe("organiser pages", () => {
  it("sends a visitor without session to the login page", async () => {
    const res = await call("/admin/t/some-cup?step=teams");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?next=%2Fadmin%2Ft%2Fsome-cup%3Fstep%3Dteams");
  });

  it("lists the org's tournaments and opens the wizard", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "list-cup");
    const list = await page("/admin", cookie);
    expect(list.res.status).toBe(200);
    expect(list.html).toContain("FC Example Cup list-cup");
    expect(list.html).toContain('href="/admin/t/list-cup"');
    expect(list.html).toContain("Neues Turnier");
    expect(list.res.headers.get("cache-control")).toBe("no-store");

    const wizard = await page("/admin/t/list-cup?step=schedule", cookie);
    expect(wizard.res.status).toBe(200);
    for (const label of ["Einstellungen", "Teams", "Gruppen", "Spielplan", "Helferlinks"]) {
      expect(wizard.html).toContain(label);
    }
    expect(wizard.html).toContain('data-step-current="schedule"');
    const snapshot = embeddedSnapshot(wizard.html) as AdminSnapshot;
    expect(snapshot.visibility).toBe("draft");
    expect(snapshot.state.teams).toHaveLength(6);

    const en = await page("/admin/t/list-cup?lang=en", cookie);
    expect(en.html).toContain("Helper links");
    expect(en.html).toContain('href="/admin/t/list-cup?step=teams&amp;lang=en"');
  });

  it("does not open another org's tournament", async () => {
    const owner = await signInAs();
    await setUpCup(owner.cookie, "foreign-cup");
    const other = await signInAs();
    const res = await call("/admin/t/foreign-cup", { cookie: other.cookie });
    expect(res.status).toBe(404);
  });
});

describe("helper page", () => {
  it("renders for a valid link, also for a draft, and 404 for a bad or revoked one", async () => {
    const { cookie } = await signInAs();
    const { token, linkId, version } = await setUpCup(cookie, "helper-page");
    const ok = await page(`/h/${token}`);
    expect(ok.res.status).toBe(200);
    expect(ok.html).toContain("Tore eintragen");
    expect(ok.html).toContain('data-slot="intro"');
    expect(ok.html).toContain('id="notice"');
    expect(ok.html).toContain('src="/v/a1b2c3d4e5f6/js/helper.js"');
    expect(embeddedSnapshot(ok.html).matches.length).toBeGreaterThan(0);
    expect(ok.res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(ok.res.headers.get("cache-control")).toBe("no-store");
    const en = await page(`/h/${token}?lang=en`);
    expect(en.html).toContain("Enter goals");

    expect((await call("/h/not-a-token")).status).toBe(404);
    expect((await call("/h/AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
    await command(cookie, "helper-page", {
      type: "revokeHelperLink",
      expectedVersion: version,
      linkId,
    });
    const revoked = await page(`/h/${token}`);
    expect(revoked.res.status).toBe(404);
    expect(revoked.html).toContain("Dieser Helferlink ist beendet.");
    // A dead link still shows whose page this is and the way home.
    expect(revoked.html).toContain('<a class="brand" href="/">');
  });

  it("gives a helper link no way into organiser routes", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "helper-walls");
    const helperPage = await page(`/h/${token}`);
    expect(helperPage.html).not.toContain("/admin");
    // The helper has no session: organiser pages and API stay closed.
    expect((await call("/admin")).status).toBe(302);
    expect((await call("/admin/t/helper-walls")).status).toBe(302);
    expect((await call("/api/v1/admin/tournaments/helper-walls/state")).status).toBe(401);
    // The token does not work as an organiser credential either.
    const asAdmin = await call(`/api/v1/admin/tournaments/helper-walls/state?token=${token}`);
    expect(asAdmin.status).toBe(401);
    // And the helper API refuses organiser commands.
    const version = await adminVersion(cookie, "helper-walls");
    for (const body of [
      { type: "setVisibility", expectedVersion: version, visibility: "public" },
      { type: "rotateHelperLink", expectedVersion: version, label: "Mehr" },
      {
        type: "updateDetails",
        expectedVersion: version,
        name: "X",
        date: "2027-01-09",
        venue: null,
        sponsor: null,
        hideRanking: true,
      },
    ]) {
      const res = await call(`/api/v1/helper/${token}/commands`, { body });
      expect(res.status).toBe(403);
    }
  });
});

describe("public pages", () => {
  it("renders the plan with its sections in German and English", async () => {
    await publicCup("plan-cup");
    const de = await page("/t/plan-cup");
    expect(de.res.status).toBe(200);
    for (const label of [
      "Läuft gerade",
      "Gleich dran",
      "Abgepfiffen",
      "Tabellen",
      "Endstand",
      "Spielplan",
    ]) {
      expect(de.html).toContain(label);
    }
    expect(de.html).toContain("FC Example Cup plan-cup");
    expect(de.html).toContain('href="/t/plan-cup/tv"');
    expect(embeddedSnapshot(de.html).tournament.slug).toBe("plan-cup");
    const en = await page("/t/plan-cup?lang=en&group=A");
    expect(en.html).toContain("On the pitch");
    expect(en.html).toContain("Final ranking");
    expect(en.html).toContain('href="/t/plan-cup?group=A"');
  });

  it("does not show a draft tournament", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "draft-cup");
    for (const path of ["", "/tv", "/print", "/embed"]) {
      const res = await call(`/t/draft-cup${path}`);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
  });

  it("renders the TV view split and full", async () => {
    await publicCup("tv-cup");
    const split = await page("/t/tv-cup/tv");
    expect(split.res.status).toBe(200);
    expect(split.html).toContain('class="tv tv-split"');
    expect(split.html).toContain('href="/v/a1b2c3d4e5f6/css/tv.css"');
    expect(split.html).toContain('src="/v/a1b2c3d4e5f6/js/tv.js"');
    expect(split.html).toContain('data-slot="tables"');
    expect(split.html).toContain('data-slot="lanes"');
    // The hall sees no footer, so the TV header carries the brand.
    expect(split.html).toContain('<span class="plan-brand">');
    const full = await page("/t/tv-cup/tv?ansicht=voll&lang=en");
    expect(full.html).toContain('class="tv tv-full"');
    expect(full.html).toContain('data-slot="schedule"');
  });

  it("gives the TV view a QR code with the absolute address of the public plan", async () => {
    await publicCup("qr-cup");
    const german = await page("/t/qr-cup/tv");
    expect(german.html).toContain(`data-slot="qr" data-url="${ORIGIN}/t/qr-cup"`);
    expect(german.html).toContain("turnierwand.example/t/qr-cup");
    expect(german.html).toContain("Zum Mitverfolgen am Handy scannen");
    const english = await page("/t/qr-cup/tv?lang=en");
    expect(english.html).toContain(`data-url="${ORIGIN}/t/qr-cup?lang=en"`);
    const full = await page("/t/qr-cup/tv?ansicht=voll");
    expect(full.html).not.toContain('data-slot="qr"');
  });

  it("builds the QR address from PUBLIC_URL, also when the TV page opens on another host", async () => {
    await publicCup("origin-cup");
    const res = await exports.default.fetch(new Request("https://hall.example/t/origin-cup/tv"));
    expect(await res.text()).toContain(`data-url="${ORIGIN}/t/origin-cup"`);
  });

  it("renders the print view", async () => {
    await publicCup("print-cup");
    const { res, html } = await page("/t/print-cup/print");
    expect(res.status).toBe(200);
    expect(html).toContain('href="/v/a1b2c3d4e5f6/css/print.css"');
    expect(html).toContain("Spielplan");
    expect(html).toContain('data-action="print"');
  });

  it("allows framing only the embed of a public tournament", async () => {
    await publicCup("embed-cup");
    const embed = await call("/t/embed-cup/embed?view=table&group=A");
    expect(embed.status).toBe(200);
    expect(embed.headers.get("content-security-policy")).toContain("frame-ancestors *");
    expect(embed.headers.get("x-frame-options")).toBeNull();
    const html = await embed.text();
    expect(html).toContain('{"view":"table","group":"A"}');
    const unknownView = await (await call("/t/embed-cup/embed?view=<x>")).text();
    expect(unknownView).toContain('{"view":"matches","group":""}');
    const plan = await call("/t/embed-cup");
    expect(plan.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});

describe("hidden ranking in the pages", () => {
  it("leaves the ranking out of every public view", async () => {
    const { cookie } = await publicCup("hidden-pages");
    const state = await json<AdminSnapshot>(
      await call("/api/v1/admin/tournaments/hidden-pages/state", { cookie }),
    );
    const res = await command(cookie, "hidden-pages", {
      type: "updateDetails",
      expectedVersion: state.version,
      name: "FC Example Youth Cup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: true,
    });
    expect(res.status).toBe(200);
    for (const path of ["", "/tv", "/print", "/embed?view=table"]) {
      const { html } = await page(`/t/hidden-pages${path}`);
      const snapshot = embeddedSnapshot(html);
      expect(snapshot.tournament.hideRanking).toBe(true);
      expect(snapshot.groups.every((g) => g.table.rows.length === 0)).toBe(true);
      expect(snapshot.finalRanking.rows).toEqual([]);
      expect(html).not.toContain('data-slot="tables"');
      expect(html).not.toContain('data-slot="ranking"');
    }
    expect((await page("/t/hidden-pages")).html).toContain(
      "Die Rangliste ist für dieses Turnier ausgeblendet.",
    );
    expect((await page("/t/hidden-pages/embed?view=table&lang=en")).html).toContain(
      "The ranking is hidden for this tournament.",
    );
  });
});
