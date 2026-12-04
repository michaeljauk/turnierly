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
      : a.kind === "waiting" || a.kind === "queued"
        ? `${a.kind} ${a.match.number} -> ${a.step}`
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
    expect(shown(day(matches))).toEqual([
      "live 3 -> results",
      "queued 5 -> results",
      "next 4 -> results",
      "queued 6 -> results",
    ]);
  });

  it("offers no match to start on a field where a match is running, and queues the ones behind it", () => {
    expect(shown(day([match(1, "live"), match(2), match(3)]))).toEqual([
      "live 1 -> results",
      "queued 3 -> results",
      "next 2 -> results",
    ]);
  });

  describe("with one field", () => {
    const onlyField = (n: number, status: Status = "scheduled") => ({
      ...match(n, status),
      field: 1,
    });

    it("lists the next two matches behind the running match, without a result link to start them", () => {
      const matches = [
        onlyField(1, "final"),
        onlyField(2, "live"),
        ...[3, 4, 5, 6].map((n) => onlyField(n)),
      ];
      expect(shown(day(matches))).toEqual([
        "live 2 -> results",
        "queued 3 -> results",
        "queued 4 -> results",
      ]);
    });

    it("lists what is left when fewer than two matches follow", () => {
      expect(shown(day([onlyField(1, "live"), onlyField(2)]))).toEqual([
        "live 1 -> results",
        "queued 2 -> results",
      ]);
      expect(shown(day([onlyField(1, "live")]))).toEqual(["live 1 -> results"]);
    });

    it("offers the first match to start when none runs, with the next two behind it", () => {
      const matches = [onlyField(1, "final"), ...[2, 3, 4, 5].map((n) => onlyField(n))];
      expect(shown(day(matches))).toEqual([
        "next 2 -> results",
        "queued 3 -> results",
        "queued 4 -> results",
      ]);
    });

    it("lists nothing behind the last match of the field", () => {
      expect(shown(day([onlyField(1, "final"), onlyField(2)]))).toEqual(["next 2 -> results"]);
    });

    it("queues the matches by kick-off, whatever the order of the list", () => {
      const matches = [onlyField(5), onlyField(3), onlyField(1, "live"), onlyField(4)];
      expect(shown(day(matches))).toEqual([
        "live 1 -> results",
        "queued 3 -> results",
        "queued 4 -> results",
      ]);
    });
  });

  it("queues the matches behind the first running match of a field only", () => {
    const onField = (n: number, status: Status = "scheduled") => ({
      ...match(n, status),
      field: 1,
    });
    const matches = [onField(1, "live"), onField(2, "live"), onField(3), onField(4), onField(5)];
    expect(shown(day(matches))).toEqual([
      "live 1 -> results",
      "queued 3 -> results",
      "queued 4 -> results",
      "live 2 -> results",
    ]);
  });

  describe("with four fields", () => {
    const onField = (n: number, field: number, status: Status = "scheduled") => ({
      ...match(n, status),
      field,
      scheduledAt: `2027-01-09T${String(9 + Math.floor(n / 10)).padStart(2, "0")}:00`,
    });

    it("queues one match under each running match and each next match", () => {
      const matches = [
        onField(1, 1, "live"),
        onField(2, 2, "live"),
        onField(11, 1),
        onField(12, 1),
        onField(13, 1),
        onField(14, 2),
        onField(15, 3),
        onField(16, 4),
      ];
      expect(shown(day(matches))).toEqual([
        "live 1 -> results",
        "queued 11 -> results",
        "live 2 -> results",
        "queued 14 -> results",
        "next 15 -> results",
        "next 16 -> results",
      ]);
    });

    it("lists eight rows when all four fields are live", () => {
      const matches = [1, 2, 3, 4].flatMap((field) => [
        onField(field, field, "live"),
        onField(10 + field, field),
        onField(20 + field, field),
      ]);
      expect(shown(day(matches))).toEqual([
        "live 1 -> results",
        "queued 11 -> results",
        "live 2 -> results",
        "queued 12 -> results",
        "live 3 -> results",
        "queued 13 -> results",
        "live 4 -> results",
        "queued 14 -> results",
      ]);
    });

    it("lists the next match of each idle field with one match behind it", () => {
      const matches = [1, 2, 3, 4].flatMap((field) => [
        onField(field, field),
        onField(10 + field, field),
        onField(20 + field, field),
      ]);
      expect(shown(day(matches))).toEqual([
        "next 1 -> results",
        "queued 11 -> results",
        "next 2 -> results",
        "queued 12 -> results",
        "next 3 -> results",
        "queued 13 -> results",
        "next 4 -> results",
        "queued 14 -> results",
      ]);
    });

    it("counts a field without a match left as a field of the tournament", () => {
      const matches = [
        onField(1, 1, "final"),
        onField(2, 2, "final"),
        onField(3, 3, "final"),
        onField(11, 4),
        onField(12, 4),
        onField(13, 4),
      ];
      expect(shown(day(matches))).toEqual(["next 11 -> results", "queued 12 -> results"]);
    });
  });

  it("shows two running matches first, by kick-off, with the matches behind each", () => {
    const matches = [match(4, "live"), match(3, "live"), match(6), match(5), match(7)];
    expect(shown(day(matches))).toEqual([
      "live 3 -> results",
      "queued 5 -> results",
      "queued 7 -> results",
      "live 4 -> results",
      "queued 6 -> results",
    ]);
  });

  it("offers the first match by kick-off on a free field, also when its time has passed", () => {
    const late = { ...match(6), scheduledAt: "2027-01-09T08:00" };
    expect(shown(day([match(5), late, match(4), match(1, "final")]))).toEqual([
      "next 6 -> results",
      "queued 4 -> results",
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

  it("shows a match whose teams are not decided as waiting, and keeps its field closed for later matches, which wait behind it", () => {
    const undecided = { ...match(3), home: { kind: "matchWinner" } };
    expect(shown(day([match(1, "final"), match(2), undecided, match(5)]))).toEqual([
      "next 2 -> results",
      "waiting 3 -> results",
      "queued 5 -> results",
    ]);
  });

  it("keeps the match itself in a match action, so the tap opens exactly that match", () => {
    const [first] = nextActions(day([match(1, "live"), match(2)]));
    expect(first).toMatchObject({ kind: "match", step: "results", match: { id: "m1" } });
  });
});
