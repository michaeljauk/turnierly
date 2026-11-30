import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../src/index.tsx";

describe("app", () => {
  it("answers /healthz with ok", async () => {
    const res = await app.request("/healthz", {}, env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("renders the German start page by default", async () => {
    const res = await app.request("/", {}, env);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<span class="wordmark">turnierwand</span>');
    expect(html).toContain("<h1>Der Turnierplan für Halle, Handy und Fernseher.</h1>");
    expect(html).toContain('lang="de"');
    expect(html).not.toContain("prefers-color-scheme");
  });

  it("renders English with ?lang=en", async () => {
    const res = await app.request("/?lang=en", {}, env);
    expect(await res.text()).toContain("The tournament plan for the hall, the phone and the TV.");
  });

  it("has the registry tables from the migration", async () => {
    const rows = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('orgs','users','tournaments')",
    ).all<{ name: string }>();
    expect(rows.results.map((r) => r.name).sort()).toEqual(["orgs", "tournaments", "users"]);
  });
});
