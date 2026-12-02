import { describe, expect, it } from "vitest";
import { type DaySnapshot, nextActions } from "../public/js/detail/next-actions.js";

/** What "Als Nächstes" offers before and on the tournament day. */

type Status = "scheduled" | "live" | "final";

/** Two fields, two matches per slot: match n kicks off in slot ceil(n / 2) on field 2 - n % 2. */
function match(number: number, status: Status = "scheduled") {
  const slot = Math.ceil(number / 2);
  return {
    id: `m${number}`,
    number,
    field: 2 - (number % 2),
    scheduledAt: `2027-01-09T${String(9 + slot).padStart(2, "0")}:00`,
    status,
    groupId: "ga",
    home: { kind: "team" },
    away: { kind: "team" },
  };
}

function day(
  matches: ReturnType<typeof match>[],
  options: { visibility?: string; tie?: boolean } = {},
): DaySnapshot {
  const group = {
    id: "ga",
    name: "Gruppe A",
    table: { rows: [{ needsDecider: options.tie ? "lots" : null }, { needsDecider: null }] },
  };
  return {
    visibility: options.visibility ?? "public",
    state: { teams: [1, 2, 3, 4], groups: [group], matches },
    groups: [group],
    matches,
    helperLinks: [],
  };
}

const shown = (snap: DaySnapshot) =>
  nextActions(snap).map((a) =>
    a.kind === "match"
      ? `${a.live ? "live" : "next"} ${a.match.number} -> ${a.step}`
      : a.kind === "waiting"
        ? `waiting ${a.match.number} -> ${a.step}`
        : a.kind === "decision"
          ? `decide ${a.group.name} by ${a.decider} -> ${a.step}`
          : `${a.kind} -> ${a.step}`,
  );

describe("next actions", () => {
  it("offers the one next setup step before the tournament is public", () => {
    expect(shown(day([match(1), match(2)], { visibility: "draft" }))).toEqual(["step -> publish"]);
    expect(shown({ ...day([]), state: { teams: [], groups: [], matches: [] } })).toEqual([
      "step -> teams",
    ]);
  });

  it("leads with the running match and the next match of each free field, each to its result entry", () => {
    const matches = [1, 2, 3, 4, 5, 6].map((n) => match(n, n <= 2 ? "final" : "scheduled"));
    matches[2] = match(3, "live");
    expect(shown(day(matches))).toEqual(["live 3 -> results", "next 4 -> results"]);
  });

  it("offers no next match on a field where a match is running", () => {
    expect(shown(day([match(1, "live"), match(2), match(3)]))).toEqual([
      "live 1 -> results",
      "next 2 -> results",
    ]);
  });

  it("offers no next match at all when the only field has a running match", () => {
    const onlyField = (n: number, status: Status = "scheduled") => ({
      ...match(n, status),
      field: 1,
    });
    expect(shown(day([onlyField(1, "live"), onlyField(2), onlyField(3)]))).toEqual([
      "live 1 -> results",
    ]);
    expect(shown(day([onlyField(1, "final"), onlyField(2), onlyField(3)]))).toEqual([
      "next 2 -> results",
    ]);
  });

  it("shows two running matches first, by kick-off, and no next match while every field is busy", () => {
    const matches = [match(4, "live"), match(3, "live"), match(6), match(5), match(7)];
    expect(shown(day(matches))).toEqual(["live 3 -> results", "live 4 -> results"]);
  });

  it("offers the first match by kick-off on a free field, also when its time has passed", () => {
    const late = { ...match(6), scheduledAt: "2027-01-09T08:00" };
    expect(shown(day([match(5), late, match(4), match(1, "final")]))).toEqual([
      "next 6 -> results",
      "next 5 -> results",
    ]);
  });

  it("puts an open decision first, next to the matches still to play", () => {
    expect(shown(day([match(1, "final"), match(2, "live"), match(3)], { tie: true }))).toEqual([
      "decide Gruppe A by lots -> decisions",
      "live 2 -> results",
      "next 3 -> results",
    ]);
  });

  it("leads to the results when every match is played and nothing is open", () => {
    expect(shown(day([match(1, "final"), match(2, "final")]))).toEqual(["done -> results"]);
    expect(shown(day([match(1, "final")], { tie: true }))).toEqual([
      "decide Gruppe A by lots -> decisions",
    ]);
  });

  it("shows the running match of a draft tournament, with the step that publishes it next to the matches", () => {
    const draft = { visibility: "draft" };
    expect(shown(day([match(1, "live"), match(2)], draft))).toEqual([
      "live 1 -> results",
      "next 2 -> results",
      "step -> publish",
    ]);
    expect(shown(day([match(1, "final"), match(2)], draft))).toEqual([
      "next 2 -> results",
      "step -> publish",
    ]);
    expect(shown(day([match(1, "final"), match(2, "final")], draft))).toEqual(["done -> results"]);
  });

  it("shows a match whose teams are not decided as waiting, and keeps its field closed for later matches", () => {
    const undecided = { ...match(3), home: { kind: "matchWinner" } };
    expect(shown(day([match(1, "final"), match(2), undecided, match(5)]))).toEqual([
      "next 2 -> results",
      "waiting 3 -> results",
    ]);
  });

  it("keeps the match itself in a match action, so the tap opens exactly that match", () => {
    const [first] = nextActions(day([match(1, "live"), match(2)]));
    expect(first).toMatchObject({ kind: "match", step: "results", match: { id: "m1" } });
  });
});
