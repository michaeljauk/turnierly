import { describe, expect, it } from "vitest";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";
import { helperCommand } from "./helpers/cup";

/**
 * Recorded kick-off and final whistle, and expected times, in the public snapshot of API v1. The
 * test cup plays on 2027-01-09, after the clock of this test: every expected time is the planned
 * one.
 */

interface PublicMatch {
  id: string;
  stageId: string;
  status: string;
  scheduledAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  expectedAt: string | null;
  expectedNotBefore: boolean;
}

interface PublicSnapshot {
  version: number;
  tournament: { showExpectedTimes: boolean };
  matches: PublicMatch[];
}

const WALL_CLOCK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

async function publicCup(slug: string) {
  const { cookie } = await signInAs();
  let { version, token } = await setUpCup(cookie, slug);
  const send = async (cmd: Record<string, unknown>) => {
    const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
    const body = await json<{ version: number }>(res);
    if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
    version = body.version;
  };
  await send({ type: "setVisibility", visibility: "public" });
  const read = async () => json<PublicSnapshot>(await call(`/api/v1/tournaments/${slug}`));
  const details = (extra: Record<string, unknown>) =>
    send({
      type: "updateDetails",
      name: "Example Cup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: false,
      ...extra,
    });
  /** The organiser takes back the newest result entry of a match. */
  const undo = async (matchId: string) => {
    const res = await command(cookie, slug, { type: "undo", matchId });
    expect(res.status).toBe(200);
  };
  return { token, read, details, undo };
}

describe("public snapshot: kick-off and final whistle", () => {
  it("carries the recorded times, and an undone Abpfiff removes its time", async () => {
    const cup = await publicCup("times-cup");
    const [first] = (await cup.read()).matches;
    if (!first) throw new Error("no match");
    expect(first).toMatchObject({ startedAt: null, finishedAt: null });

    expect((await helperCommand(cup.token, { type: "startMatch", matchId: first.id })).status).toBe(
      200,
    );
    const started = (await cup.read()).matches.find((m) => m.id === first.id);
    expect(started?.startedAt).toMatch(WALL_CLOCK);
    expect(started?.finishedAt).toBeNull();
    expect(started?.expectedAt).toBeNull();

    expect(
      (await helperCommand(cup.token, { type: "finishMatch", matchId: first.id })).status,
    ).toBe(200);
    const finished = (await cup.read()).matches.find((m) => m.id === first.id);
    expect(finished?.startedAt).toBe(started?.startedAt);
    expect(finished?.finishedAt).toMatch(WALL_CLOCK);

    await cup.undo(first.id);
    const undone = (await cup.read()).matches.find((m) => m.id === first.id);
    expect(undone).toMatchObject({ status: "live", finishedAt: null });
    expect(undone?.startedAt).toBe(started?.startedAt);
  });
});

describe("public snapshot: expected times", () => {
  it("gives every open match an expected time and says whether it waits for a result", async () => {
    const cup = await publicCup("expected-cup");
    const snapshot = await cup.read();
    expect(snapshot.tournament.showExpectedTimes).toBe(true);
    for (const m of snapshot.matches) {
      expect(m.expectedAt).toBe(m.scheduledAt);
    }
    // The semifinals wait for group matches that have not started.
    const finals = snapshot.matches.filter((m) => m.stageId === "finals");
    expect(finals.length).toBeGreaterThan(0);
    expect(finals.every((m) => m.expectedNotBefore)).toBe(true);
    expect(
      snapshot.matches.filter((m) => m.stageId === "groups").map((m) => m.expectedNotBefore),
    ).not.toContain(true);
  });

  it("sends no expected time while the organiser switched them off, until switched on", async () => {
    const cup = await publicCup("expected-off-cup");
    await cup.details({ showExpectedTimes: false });
    const off = await cup.read();
    expect(off.tournament.showExpectedTimes).toBe(false);
    expect(off.matches.map((m) => m.expectedAt)).toEqual(off.matches.map(() => null));
    // An older client sends no value: the stored one stays.
    await cup.details({});
    expect((await cup.read()).tournament.showExpectedTimes).toBe(false);
    await cup.details({ showExpectedTimes: true });
    const on = await cup.read();
    expect(on.tournament.showExpectedTimes).toBe(true);
    expect(on.matches.every((m) => m.expectedAt === m.scheduledAt)).toBe(true);
  });
});
