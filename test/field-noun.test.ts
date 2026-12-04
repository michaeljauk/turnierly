import { describe, expect, it } from "vitest";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

/**
 * The word for a playing area (field, table, court) is a tournament detail: the organiser sets
 * it with `updateDetails`, the room keeps it, and every snapshot and the public API carry it. A
 * client that does not know the word sends none and must not reset it.
 */

const DETAILS = {
  type: "updateDetails",
  name: "Example Cup",
  date: "2027-01-09",
  venue: null,
  sponsor: null,
  hideRanking: false,
};

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

/** Sends `updateDetails` with the current version; answers the status of the command. */
async function updateDetails(
  cookie: string,
  slug: string,
  extra: Record<string, unknown>,
): Promise<number> {
  return (await sendDetails(cookie, slug, extra)).status;
}

/** Sends `updateDetails` with the current version; answers the whole response. */
async function sendDetails(cookie: string, slug: string, extra: Record<string, unknown>) {
  const { version } = await adminState(cookie, slug);
  return command(cookie, slug, { ...DETAILS, ...extra, expectedVersion: version });
}

/** The word in the organiser state, the public API and the helper state. */
async function nounEverywhere(cookie: string, slug: string, token: string) {
  const publicSnapshot = await json<PublicSnapshot>(await call(`/api/v1/tournaments/${slug}`));
  const helperSnapshot = await json<PublicSnapshot>(await call(`/api/v1/helper/${token}/state`));
  return {
    admin: (await adminState(cookie, slug)).tournament.fieldNoun,
    api: publicSnapshot.tournament.fieldNoun,
    helper: helperSnapshot.tournament.fieldNoun,
  };
}

/** A public cup, so that the public API answers. */
async function publicCup(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug);
  const { version } = await adminState(cookie, slug);
  await command(cookie, slug, {
    type: "setVisibility",
    visibility: "public",
    expectedVersion: version,
  });
  return { cookie, token };
}

const everywhere = (noun: string) => ({ admin: noun, api: noun, helper: noun });

describe("word for a playing area", () => {
  it("is field in a tournament that never chose one", async () => {
    const { cookie, token } = await publicCup("noun-absent");
    expect(await nounEverywhere(cookie, "noun-absent", token)).toEqual(everywhere("field"));
  });

  it("is stored and sent everywhere when the organiser chooses table or court", async () => {
    const { cookie, token } = await publicCup("noun-set");
    expect(await updateDetails(cookie, "noun-set", { fieldNoun: "table" })).toBe(200);
    expect(await nounEverywhere(cookie, "noun-set", token)).toEqual(everywhere("table"));
    expect(await updateDetails(cookie, "noun-set", { fieldNoun: "court" })).toBe(200);
    expect(await nounEverywhere(cookie, "noun-set", token)).toEqual(everywhere("court"));
  });

  it("goes back to field when the organiser chooses field again", async () => {
    const { cookie, token } = await publicCup("noun-clear");
    await updateDetails(cookie, "noun-clear", { fieldNoun: "table" });
    expect(await updateDetails(cookie, "noun-clear", { fieldNoun: "field" })).toBe(200);
    expect(await nounEverywhere(cookie, "noun-clear", token)).toEqual(everywhere("field"));
  });

  it("refuses a word that is not on the list and keeps the stored one", async () => {
    const { cookie, token } = await publicCup("noun-invalid");
    await updateDetails(cookie, "noun-invalid", { fieldNoun: "table" });
    for (const fieldNoun of ["hall", "Table", "", null]) {
      const res = await sendDetails(cookie, "noun-invalid", { fieldNoun });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, code: "badRequest" });
    }
    expect(await nounEverywhere(cookie, "noun-invalid", token)).toEqual(everywhere("table"));
  });

  it("stays when a client that does not know the word saves the details", async () => {
    const { cookie, token } = await publicCup("noun-old-client");
    await updateDetails(cookie, "noun-old-client", { fieldNoun: "court" });
    expect(await updateDetails(cookie, "noun-old-client", { name: "Example Cup 2" })).toBe(200);
    const state = await adminState(cookie, "noun-old-client");
    expect(state.tournament.name).toBe("Example Cup 2");
    expect(await nounEverywhere(cookie, "noun-old-client", token)).toEqual(everywhere("court"));
  });
});
