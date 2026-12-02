import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInvite } from "../src/routes/auth";
import { call, createTournament, signInAs } from "./helpers/api";

/** Start page, invite page and tournament list for people who are not developers. */

/**
 * A page and its status. Every page carries its whole text catalog as a JSON block for the
 * browser, so `html` leaves that block out: what is left is what the server rendered.
 */
const get = async (path: string, cookie?: string) => {
  const res = await call(path, cookie ? { cookie } : {});
  const html = (await res.text()).replace(
    /<script type="application\/json" id="turnierwand-ui">.*?<\/script>/s,
    "",
  );
  return { res, html };
};

afterEach(() => vi.useRealTimers());

describe("start page", () => {
  it("offers the first setup only while setup is not done, then tells parents how to find a plan", async () => {
    await env.DB.prepare("DELETE FROM setup").run();
    const before = await get("/");
    expect(before.html).toContain("Ersteinrichtung");
    expect(before.html).not.toContain("Scanne den QR-Code der Veranstalter");

    const { userId } = await signInAs();
    await env.DB.prepare(
      "INSERT INTO setup (id, completed_at, user_id) VALUES (1, '2026-12-01T09:00:00Z', ?)",
    )
      .bind(userId)
      .run();
    const after = await get("/");
    expect(after.html).not.toContain("Ersteinrichtung");
    expect(after.html).not.toContain('href="/setup"');
    expect(after.html).toContain("Scanne den QR-Code der Veranstalter");
    expect(after.html).toContain("Anmeldung für Veranstalter");
    // No tournament list for anonymous visitors.
    expect(after.html).not.toContain("/t/");
  });
});

describe("invite page", () => {
  const invite = async (role: "admin" | "organiser") => {
    const { userId, orgId } = await signInAs();
    const user = { userId, orgId, role: "admin", displayName: "Organiser", sessionId: "s" };
    return (await createInvite(env, user as never, role)).token;
  };

  it("shows a valid invite with its role and the form", async () => {
    const organiser = await get(`/invite/${await invite("organiser")}`);
    expect(organiser.res.status).toBe(200);
    expect(organiser.html).toContain('data-auth="invite"');
    expect(organiser.html).toContain("Du wirst als Veranstalter eingeladen");
    const admin = await get(`/invite/${await invite("admin")}`);
    expect(admin.html).toContain("Du wirst als Admin eingeladen");
  });

  it("shows a used invite without a form and says what to do", async () => {
    const token = await invite("organiser");
    await env.DB.prepare("UPDATE invites SET used_at = '2026-12-01T09:00:00Z'").run();
    const used = await get(`/invite/${token}`);
    expect(used.res.status).toBe(404);
    expect(used.html).toContain("Diese Einladung wurde schon benutzt.");
    expect(used.html).toContain("um eine neue Einladung");
    expect(used.html).not.toContain("<form");
    expect(used.html).not.toContain("auth.js");
  });

  it("shows an expired invite without a form", async () => {
    const token = await invite("organiser");
    await env.DB.prepare("UPDATE invites SET expires_at = 1 WHERE used_at IS NULL").run();
    const expired = await get(`/invite/${token}`);
    expect(expired.res.status).toBe(404);
    expect(expired.html).toContain("Diese Einladung ist abgelaufen.");
    expect(expired.html).not.toContain("<form");
  });

  it("answers an unknown token like a used one", async () => {
    const token = await invite("organiser");
    await env.DB.prepare("UPDATE invites SET used_at = '2026-12-01T09:00:00Z' WHERE 1 = 1").run();
    const used = await get(`/invite/${token}`);
    const unknown = await get("/invite/AAAAAAAAAAAAAAAAAAAAAA");
    expect(unknown.res.status).toBe(used.res.status);
    // The language link echoes the address that was asked for; nothing else differs.
    const withoutToken = (html: string, value: string) => html.replaceAll(value, "TOKEN");
    expect(withoutToken(unknown.html, "AAAAAAAAAAAAAAAAAAAAAA")).toBe(
      withoutToken(used.html, token),
    );
  });
});

describe("tournament list", () => {
  it("opens the create form by itself only while there is no tournament", async () => {
    const { cookie } = await signInAs();
    const empty = await get("/admin", cookie);
    expect(empty.html).toMatch(/<details class="new-tournament" open(="")?>/);
    expect(empty.html).toContain("Noch keine Turniere. Lege das erste");

    await createTournament(cookie, "list-cup");
    const list = await get("/admin", cookie);
    expect(list.html).toMatch(/<details class="new-tournament">/);
    expect(list.html).toContain('class="tournament-cards"');
    expect(list.html).not.toContain("<table");
    // One "Öffnen" target per card, named for the tournament.
    expect(list.html).toContain('aria-label="Öffnen: FC Example Cup list-cup"');
    expect(list.html.match(/href="\/admin\/t\/list-cup"/g)).toHaveLength(1);
  });

  it("fills the date with today on the calendar of the default time zone", async () => {
    // 23:30 UTC on 8 January is already 9 January in Vienna. The session is made at that time too.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-08T23:30:00Z") });
    const { cookie } = await signInAs();
    const page = await get("/admin", cookie);
    expect(page.html).toMatch(/name="date"[^>]*value="2027-01-09"/);
  });

  it("names the default time zone for the form and shows a wrong field as an error, not a hint", async () => {
    const { cookie } = await signInAs();
    const page = await get("/admin", cookie);
    expect(page.html).toMatch(/data-form="create"[^>]*data-time-zone="Europe\/Vienna"/);
    for (const name of ["slug", "date", "time"]) {
      expect(page.html).toMatch(new RegExp(`class="field-error"[^>]*data-slot="${name}-problem"`));
    }
  });

  it("offers the address as a preview with a way to change it, not as a required field", async () => {
    const { cookie } = await signInAs();
    const page = await get("/admin", cookie);
    expect(page.html).toContain('data-slot="slug-preview"');
    expect(page.html).toContain(">ändern<");
    expect(page.html).not.toContain("pattern=");
    expect(page.html).toContain("novalidate");
  });
});

describe("small buttons", () => {
  const [appCss = ""] = Object.values(
    import.meta.glob<string>("../public/css/app.css", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  );

  it("are at least 44 px high on a phone", () => {
    const phone = /@media \(width <= 600px\) \{\s*\.button\.small \{\s*min-height: (\d+)px;/.exec(
      appCss,
    );
    expect(Number(phone?.[1])).toBeGreaterThanOrEqual(44);
  });
});
