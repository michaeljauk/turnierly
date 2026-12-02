/**
 * Helper links on the share page: an organiser sees a link again after a reload, only an
 * organiser session reads it, no public, TV or helper response carries it, and revoking ends it.
 */
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { openToken, sealToken } from "../src/auth/sealed-token";
import type { AdminSnapshot } from "../src/room/snapshot";
import type { ShareTargets } from "../src/routes/share-targets";
import { call, command, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";

const SECRET = "test-session-secret-with-at-least-32-chars";

async function share(cookie: string, slug: string): Promise<ShareTargets> {
  const res = await call(`/api/v1/admin/tournaments/${slug}/share`, { cookie });
  expect(res.status).toBe(200);
  return json<ShareTargets>(res);
}

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

/** Runs one organiser command with the current version; answers its `data`. */
async function run(cookie: string, slug: string, cmd: Record<string, unknown>) {
  const { version } = await adminState(cookie, slug);
  const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
  const body = await json<{ data: { linkId: string; token: string } | null; code?: string }>(res);
  return { status: res.status, ...body };
}

const roomOf = async (slug: string) => {
  const row = await env.DB.prepare("SELECT id FROM tournaments WHERE slug = ?")
    .bind(slug)
    .first<{ id: string }>();
  return env.TOURNAMENT.get(env.TOURNAMENT.idFromName(String(row?.id)));
};

/** A cup with a link for the whole tournament and one for field 2. */
async function cupWithLinks(slug: string) {
  const { cookie, orgId } = await signInAs();
  const first = await setUpCup(cookie, slug);
  const second = await run(cookie, slug, { type: "rotateHelperLink", label: "Feld 2", field: 2 });
  if (!second.data) throw new Error("no second link");
  return { cookie, orgId, first, second: second.data };
}

describe("helper links on the share page", () => {
  it("shows a created link again after a reload, at the address of the request", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-reload");
    const targets = await share(cookie, "sl-reload");
    expect(targets.helpers).toEqual([
      { linkId: first.linkId, url: `${ORIGIN}/h/${first.token}` },
      { linkId: second.linkId, url: `${ORIGIN}/h/${second.token}` },
    ]);
    const links = (await adminState(cookie, "sl-reload")).helperLinks;
    expect(links.find((l) => l.id === second.linkId)?.field).toBe(2);
    expect(links.find((l) => l.id === first.linkId)?.field).toBeUndefined();
  });

  it("puts the addresses into the share page itself, so it loads with one request", async () => {
    const { cookie, second } = await cupWithLinks("sl-page");
    const html = await (await call("/admin/t/sl-page?step=share", { cookie })).text();
    const block = /<script type="application\/json" id="turnierwand-share">(.*?)<\/script>/s.exec(
      html,
    );
    const embedded = JSON.parse(block?.[1] ?? "null") as ShareTargets;
    expect(embedded.plan).toBe(`${ORIGIN}/t/sl-page`);
    expect(embedded.helpers.map((h) => h.url)).toContain(`${ORIGIN}/h/${second.token}`);
    // An old bookmark of the helper links step opens the share step.
    const old = await (await call("/admin/t/sl-page?step=helpers", { cookie })).text();
    expect(old).toContain('id="turnierwand-share"');
    // Other steps leave the tokens out of the page.
    const settings = await (await call("/admin/t/sl-page?step=settings", { cookie })).text();
    expect(settings).not.toContain(second.token);
  });

  it("builds every address from the origin of the request, so a self-hosted copy shows its own", async () => {
    const { cookie, second } = await cupWithLinks("sl-origin");
    const origin = "http://192.168.1.20:8787";
    const res = await exports.default.fetch(
      new Request(`${origin}/api/v1/admin/tournaments/sl-origin/share`, { headers: { cookie } }),
    );
    const targets = await json<ShareTargets>(res);
    expect(targets).toMatchObject({
      plan: `${origin}/t/sl-origin`,
      tv: `${origin}/t/sl-origin/tv`,
      tvSchedule: `${origin}/t/sl-origin/tv?ansicht=voll`,
      print: `${origin}/t/sl-origin/print`,
      embed: `${origin}/t/sl-origin/embed`,
    });
    expect(targets.helpers.map((h) => h.url)).toContain(`${origin}/h/${second.token}`);
  });

  it("lets only an organiser session of the tournament's club read the links", async () => {
    const { orgId, first } = await cupWithLinks("sl-who");
    expect((await call("/api/v1/admin/tournaments/sl-who/share")).status).toBe(401);
    const withToken = await call(`/api/v1/admin/tournaments/sl-who/share?token=${first.token}`, {
      headers: { authorization: `Bearer ${first.token}` },
    });
    expect(withToken.status).toBe(401);
    const stranger = await signInAs("admin");
    const foreign = await call("/api/v1/admin/tournaments/sl-who/share", {
      cookie: stranger.cookie,
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.text()).not.toContain(first.token);
    const colleague = await signInAs("organiser", orgId);
    expect((await share(colleague.cookie, "sl-who")).helpers).toHaveLength(2);
  });

  it("keeps every token out of public, TV, print, widget and helper responses", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-leak");
    await run(cookie, "sl-leak", { type: "setVisibility", visibility: "public" });
    const tokens = [first.token, second.token];
    const bodies: [string, string][] = [];
    for (const path of [
      "/api/v1/tournaments/sl-leak",
      "/t/sl-leak",
      "/t/sl-leak/tv",
      "/t/sl-leak/tv?ansicht=voll",
      "/t/sl-leak/print",
      "/t/sl-leak/embed",
      `/api/v1/helper/${first.token}/state`,
    ]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      bodies.push([path, await res.text()]);
    }
    for (const [path, body] of bodies) {
      for (const token of tokens) expect(body, path).not.toContain(token);
    }
    // The helper page of one link does not name the other link.
    const helperPage = await (await call(`/h/${first.token}`)).text();
    expect(helperPage).not.toContain(second.token);
    // Neither the organiser snapshot, which every organiser socket gets, nor the audit log.
    const state = JSON.stringify(await adminState(cookie, "sl-leak"));
    const audit = await (await call("/api/v1/admin/tournaments/sl-leak/audit", { cookie })).text();
    for (const token of tokens) {
      expect(state).not.toContain(token);
      expect(audit).not.toContain(token);
    }
  });

  it("ends a revoked or replaced link at once and does not show it again", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-revoke");
    const revoked = await run(cookie, "sl-revoke", {
      type: "revokeHelperLink",
      linkId: second.linkId,
    });
    expect(revoked.status).toBe(200);
    expect((await call(`/api/v1/helper/${second.token}/state`)).status).toBe(404);
    expect((await share(cookie, "sl-revoke")).helpers.map((h) => h.linkId)).toEqual([first.linkId]);

    const renewed = await run(cookie, "sl-revoke", {
      type: "rotateHelperLink",
      label: "Feld 1",
      field: 1,
      replaces: first.linkId,
    });
    if (!renewed.data) throw new Error("no new link");
    expect((await call(`/api/v1/helper/${first.token}/state`)).status).toBe(404);
    expect((await share(cookie, "sl-revoke")).helpers).toEqual([
      { linkId: renewed.data.linkId, url: `${ORIGIN}/h/${renewed.data.token}` },
    ]);
  });

  it("refuses a field outside 1 to 32", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "sl-field");
    for (const field of [0, 33, 1.5]) {
      const res = await run(cookie, "sl-field", { type: "rotateHelperLink", label: "X", field });
      expect(res.status, String(field)).toBe(400);
    }
  });
});

describe("helper tokens at rest", () => {
  it("keeps a token in the room only sealed, and drops it when the link ends", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-rest");
    const stub = await roomOf("sl-rest");
    const stored = () =>
      runInDurableObject(stub, (_room, state) =>
        state.storage.sql
          .exec<{ link_id: string; sealed: string }>(
            "SELECT link_id, sealed FROM helper_link_tokens",
          )
          .toArray(),
      );
    const rows = await stored();
    expect(rows.map((r) => r.link_id).sort()).toEqual([first.linkId, second.linkId].sort());
    for (const row of rows) {
      for (const token of [first.token, second.token]) expect(row.sealed).not.toContain(token);
    }
    const d1 = await env.DB.prepare("SELECT token_hash FROM helper_links WHERE id = ?")
      .bind(second.linkId)
      .first<{ token_hash: string }>();
    expect(d1?.token_hash).not.toContain(second.token);

    await run(cookie, "sl-rest", { type: "revokeHelperLink", linkId: second.linkId });
    expect((await stored()).map((r) => r.link_id)).toEqual([first.linkId]);
  });

  it("shows no address for a link whose token no longer opens, e.g. after a new secret", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-lost");
    const resealed = await sealToken({
      secret: "another-session-secret-with-32-chars-or-more",
      linkId: second.linkId,
      token: second.token,
    });
    await runInDurableObject(await roomOf("sl-lost"), (_room, state) => {
      state.storage.sql.exec(
        "UPDATE helper_link_tokens SET sealed = ? WHERE link_id = ?",
        resealed,
        second.linkId,
      );
    });
    expect((await share(cookie, "sl-lost")).helpers).toEqual([
      { linkId: first.linkId, url: `${ORIGIN}/h/${first.token}` },
      { linkId: second.linkId, url: null },
    ]);
  });
});

describe("sealed tokens", () => {
  const token = "abcdefghijklmnopqrstuv";

  it("opens with the same secret for the same link", async () => {
    const sealed = await sealToken({ secret: SECRET, linkId: "link-1", token });
    expect(sealed).not.toContain(token);
    expect(await openToken({ secret: SECRET, linkId: "link-1", sealed })).toBe(token);
  });

  it("does not open with another secret, for another link or when cut", async () => {
    const sealed = await sealToken({ secret: SECRET, linkId: "link-1", token });
    const other = "another-session-secret-with-32-chars-or-more";
    expect(await openToken({ secret: other, linkId: "link-1", sealed })).toBeNull();
    expect(await openToken({ secret: SECRET, linkId: "link-2", sealed })).toBeNull();
    expect(
      await openToken({ secret: SECRET, linkId: "link-1", sealed: sealed.slice(0, 20) }),
    ).toBeNull();
    expect(await openToken({ secret: SECRET, linkId: "link-1", sealed: "no-dot" })).toBeNull();
  });

  it("seals the same token differently each time", async () => {
    const a = await sealToken({ secret: SECRET, linkId: "link-1", token });
    const b = await sealToken({ secret: SECRET, linkId: "link-1", token });
    expect(a).not.toBe(b);
  });
});
