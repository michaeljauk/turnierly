import { describe, expect, it } from "vitest";
import { call, command, createTournament, json, setUpCup, signInAs } from "./helpers/api";
import type { AdminSnapshot } from "../src/room/snapshot";

/** A tournament without teams or without a plan cannot go public; the refusal says what is missing. */

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

const publish = async (cookie: string, slug: string) =>
  command(cookie, slug, {
    type: "setVisibility",
    expectedVersion: (await adminState(cookie, slug)).version,
    visibility: "public",
  });

describe("publishing a tournament", () => {
  it("is refused without teams and without a plan, with the list of what is missing", async () => {
    const { cookie } = await signInAs();
    await createTournament(cookie, "empty-cup");
    expect((await adminState(cookie, "empty-cup")).publishMissing).toEqual(["teams", "plan"]);
    const res = await publish(cookie, "empty-cup");
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({
      ok: false,
      code: "notReady",
      missing: ["teams", "plan"],
    });
    expect((await adminState(cookie, "empty-cup")).visibility).toBe("draft");
    expect((await call("/t/empty-cup")).status).toBe(404);
  });

  it("names only the plan when the teams are there", async () => {
    const { cookie } = await signInAs();
    const version = await createTournament(cookie, "teams-only");
    await command(cookie, "teams-only", {
      type: "setTeams",
      expectedVersion: version,
      teams: [
        { id: "a", name: "FC Alpha" },
        { id: "b", name: "FC Beta" },
      ],
    });
    const res = await publish(cookie, "teams-only");
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({ code: "notReady", missing: ["plan"] });
  });

  it("goes through with teams and a plan, and leaving a public tournament needs nothing", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "ready-cup");
    expect((await adminState(cookie, "ready-cup")).publishMissing).toEqual([]);
    expect((await publish(cookie, "ready-cup")).status).toBe(200);
    const back = await command(cookie, "ready-cup", {
      type: "setVisibility",
      expectedVersion: (await adminState(cookie, "ready-cup")).version,
      visibility: "draft",
    });
    expect(back.status).toBe(200);
  });
});
