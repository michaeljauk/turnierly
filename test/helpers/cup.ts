import { expect } from "vitest";
import type { AdminSnapshot } from "../../src/room/snapshot";
import { call, json } from "./api";

/** A command over a helper link, as the helper page sends it. */
export const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

export async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

/** Plays every group match of the cup (`setUpCup`) 2:0 for the team with the lower id. */
export async function playGroups(cookie: string, slug: string, token: string): Promise<void> {
  const state = await adminState(cookie, slug);
  for (const m of state.state.matches.filter((x) => x.stageId === "groups")) {
    const homeId = m.home.kind === "team" ? m.home.teamId : "";
    const awayId = m.away.kind === "team" ? m.away.teamId : "";
    const side = homeId < awayId ? "home" : "away";
    expect((await helperCommand(token, { type: "startMatch", matchId: m.id })).status).toBe(200);
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    expect((await helperCommand(token, { type: "finishMatch", matchId: m.id })).status).toBe(200);
  }
}

/** Starts a knockout match and makes it level 1:1. Answers the version after the second goal. */
export async function levelKnockout(token: string, matchId: string): Promise<number> {
  await helperCommand(token, { type: "startMatch", matchId });
  await helperCommand(token, { type: "goal", matchId, side: "home", delta: 1 });
  const res = await helperCommand(token, { type: "goal", matchId, side: "away", delta: 1 });
  return (await json<{ version: number }>(res)).version;
}
