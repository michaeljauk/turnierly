/**
 * Helper links on the share page: an organiser sees a link again after a reload, only an
 * organiser session reads it, no public, TV or helper response carries it, and revoking ends it.
 */
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { openToken, sealToken } from "../src/auth/sealed-token";
import { publicOrigin } from "../src/http";
import type { AdminSnapshot } from "../src/room/snapshot";
import type { ShareTargets } from "../src/routes/share-targets";
import { call, command, helperTokenOf, json, ORIGIN, setUpCup, signInAs } from "./helpers/api";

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
  const body = await json<{ data: { linkId: string } | null; code?: string }>(res);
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
  const secondToken = await helperTokenOf(cookie, slug, second.data.linkId);
  return { cookie, orgId, first, second: { linkId: second.data.linkId, token: secondToken } };
}

describe("helper links on the share page", () => {
  it("shows a created link again after a reload, at the public address", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-reload");
    const targets = await share(cookie, "sl-reload");
    expect(targets.helpers).toEqual([
      { linkId: first.linkId, url: `${ORIGIN}/h/${first.token}` },
      { linkId: second.linkId, url: `${ORIGIN}/h/${second.token}?field=2` },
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
    expect(embedded.helpers.map((h) => h.url)).toContain(`${ORIGIN}/h/${second.token}?field=2`);
    // An old bookmark of the helper links step opens the share step.
    const old = await (await call("/admin/t/sl-page?step=helpers", { cookie })).text();
    expect(old).toContain('id="turnierwand-share"');
    // Other steps leave the tokens out of the page.
    const settings = await (await call("/admin/t/sl-page?step=settings", { cookie })).text();
    expect(settings).not.toContain(second.token);
  });

  it("builds every address from PUBLIC_URL, whatever host the request used", async () => {
    const { cookie, second } = await cupWithLinks("sl-origin");
    const res = await exports.default.fetch(
      new Request("http://192.168.1.20:8787/api/v1/admin/tournaments/sl-origin/share", {
        headers: { cookie },
      }),
    );
    const targets = await json<ShareTargets>(res);
    expect(targets).toMatchObject({
      plan: `${ORIGIN}/t/sl-origin`,
      tv: `${ORIGIN}/t/sl-origin/tv`,
      tvSchedule: `${ORIGIN}/t/sl-origin/tv?ansicht=voll`,
      print: `${ORIGIN}/t/sl-origin/print`,
      embed: `${ORIGIN}/t/sl-origin/embed`,
    });
    expect(targets.helpers.map((h) => h.url)).toContain(`${ORIGIN}/h/${second.token}?field=2`);
    const page = await exports.default.fetch(
      new Request("http://192.168.1.20:8787/admin/t/sl-origin?step=share", { headers: { cookie } }),
    );
    expect(await page.text()).not.toContain("192.168.1.20");
  });

  it("opens the field of a helper link: the URL of field 2 ends in ?field=2, a link without field has none", async () => {
    const { cookie, first, second } = await cupWithLinks("sl-field-url");
    const urls = (await share(cookie, "sl-field-url")).helpers;
    expect(urls.find((h) => h.linkId === second.linkId)?.url).toMatch(/\/h\/[^/?]+\?field=2$/);
    expect(urls.find((h) => h.linkId === first.linkId)?.url).toBe(`${ORIGIN}/h/${first.token}`);
  });

  it("keeps the addresses out of every cache: the share route and the share step are no-store", async () => {
    const { cookie } = await cupWithLinks("sl-cache");
    const route = await call("/api/v1/admin/tournaments/sl-cache/share", { cookie });
    expect(route.headers.get("cache-control")).toContain("no-store");
    const page = await call("/admin/t/sl-cache?step=share", { cookie });
    expect(page.headers.get("cache-control")).toContain("no-store");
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
    const [renewedLink, ...others] = (await share(cookie, "sl-revoke")).helpers;
    expect(others).toEqual([]);
    expect(renewedLink?.linkId).toBe(renewed.data.linkId);
    expect(renewedLink?.url).toMatch(new RegExp(`^${ORIGIN}/h/[^/?]+\\?field=1$`));
  });

  it("answers a new link with its id only, not its token", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "sl-answer");
    const res = await run(cookie, "sl-answer", { type: "rotateHelperLink", label: "Feld 3" });
    expect(res.status).toBe(200);
    const token = await helperTokenOf(cookie, "sl-answer", String(res.data?.linkId));
    expect(Object.keys(res.data ?? {})).toEqual(["linkId"]);
    expect(JSON.stringify(res)).not.toContain(token);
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

  it("opens a stored value made with the key that HKDF-SHA256 derives from the secret", async () => {
    // Made outside the module: node:crypto, HKDF-SHA256 (empty salt, info "turnierwand helper
    // link token v1"), AES-256-GCM, IV 000102030405060708090a0b, link id as additional data.
    const sealed = "AAECAwQFBgcICQoL.RVwESAxRmuAyh2YDXIDi0Mh8bl6l98xY/aKUQ23E2QrwPA==";
    expect(await openToken({ secret: SECRET, linkId: "link-fixed", sealed })).toBe(
      "helper-token-fixed",
    );
    expect(await openToken({ secret: SECRET, linkId: "link-other", sealed })).toBeNull();
  });

  it("seals the same token differently each time", async () => {
    const a = await sealToken({ secret: SECRET, linkId: "link-1", token });
    const b = await sealToken({ secret: SECRET, linkId: "link-1", token });
    expect(a).not.toBe(b);
  });
});

describe("publicOrigin", () => {
  const request = new Request("http://192.168.1.20:8787/admin");

  it("prefers PUBLIC_URL", () => {
    expect(publicOrigin({ PUBLIC_URL: "https://cup.example/some/path" }, request)).toBe(
      "https://cup.example",
    );
  });

  it("uses the origin of the request for an instance without PUBLIC_URL", () => {
    expect(publicOrigin({}, request)).toBe("http://192.168.1.20:8787");
    expect(publicOrigin({ PUBLIC_URL: "  " }, request)).toBe("http://192.168.1.20:8787");
  });

  it("falls back to the request for a malformed PUBLIC_URL", () => {
    expect(publicOrigin({ PUBLIC_URL: "not a url" }, request)).toBe("http://192.168.1.20:8787");
  });
});
