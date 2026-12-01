import { describe, expect, it } from "vitest";
import { finalsFields, finalsPreview } from "../public/js/finals-form.js";
import { defaultGroupCount, groupSizes, snakeAssignment } from "../public/js/groups-plan.js";
import { knockoutRound } from "../public/js/round-name.js";
import { zoneOptions } from "../public/js/settings-form.js";
import { format, messagesFor } from "../src/i18n";

const de = messagesFor("de").ui;
const fmt = (template: string, values: Record<string, string | number>) =>
  format("de", template, values);

describe("groups: the suggested count and the spread of the teams", () => {
  it("suggests about five teams per group", () => {
    expect([0, 1, 4, 5, 6, 10, 12, 16, 100].map(defaultGroupCount)).toEqual([
      1, 1, 1, 1, 2, 2, 3, 4, 16,
    ]);
  });

  it("gives the first groups the extra team", () => {
    expect(groupSizes(10, 2)).toEqual([5, 5]);
    expect(groupSizes(11, 3)).toEqual([4, 4, 3]);
    expect(groupSizes(2, 4)).toEqual([1, 1, 0, 0]);
  });

  it("deals the teams in snake order", () => {
    const ids = ["t1", "t2", "t3", "t4", "t5", "t6"];
    expect([...snakeAssignment(ids, 2)]).toEqual([
      ["t1", 0],
      ["t2", 1],
      ["t3", 1],
      ["t4", 0],
      ["t5", 0],
      ["t6", 1],
    ]);
  });
});

describe("final round form", () => {
  it("shows no field for no final round and only the fields of a kind otherwise", () => {
    expect(finalsFields("none")).toEqual([]);
    expect(finalsFields("placement")).toEqual(["timing"]);
    expect(finalsFields("semifinal")).toEqual(["thirdPlace", "placementsBelow", "timing"]);
    expect(finalsFields("quarterfinal")).toEqual(["thirdPlace", "timing"]);
    expect(finalsFields("followUp")).toEqual(["ranks", "groupCount", "timing"]);
  });

  const preview = (over: object) =>
    finalsPreview(
      {
        kind: "semifinal",
        groupNames: ["Gruppe A", "Gruppe B"],
        thirdPlace: true,
        placementsBelow: false,
        followUpGroups: 1,
        ranks: [1, 2],
        ...over,
      } as Parameters<typeof finalsPreview>[0],
      de.finals,
      fmt,
    );

  it("lists the matches of semifinals with the group names", () => {
    expect(preview({})).toEqual([
      "Halbfinale: 1. Gruppe A gegen 2. Gruppe B und 1. Gruppe B gegen 2. Gruppe A.",
      "Spiel um Platz 3.",
      "Finale.",
    ]);
  });

  it("leaves out the match for third place and adds the placement matches on request", () => {
    expect(preview({ thirdPlace: false, placementsBelow: true })).toEqual([
      "Halbfinale: 1. Gruppe A gegen 2. Gruppe B und 1. Gruppe B gegen 2. Gruppe A.",
      "Platzierungsspiele um Platz 5 und tiefer.",
      "Finale.",
    ]);
  });

  it("says that no matches follow for no final round", () => {
    expect(preview({ kind: "none" })).toEqual([
      "Nach der Gruppenphase folgen keine weiteren Spiele.",
    ]);
  });

  it("describes a further group round and the quarterfinals", () => {
    expect(preview({ kind: "followUp", followUpGroups: 2, ranks: [1, 2] })).toEqual([
      "Weitere Gruppenrunde: 2 Gruppen mit den Gruppenplätzen 1, 2.",
    ]);
    expect(preview({ kind: "quarterfinal" })[0]).toContain("Viertelfinale");
  });
});

describe("knockout round names", () => {
  const match = (id: string, round: number, decides: { winner: number; loser: number } | null) => ({
    id,
    stageId: "finals",
    groupId: null,
    round,
    decides,
  });
  const semis = [
    match("sf1", 1, null),
    match("sf2", 1, null),
    match("third", 2, { winner: 3, loser: 4 }),
    match("final", 2, { winner: 1, loser: 2 }),
  ];
  const quarters = [
    ...[1, 2, 3, 4].map((n) => match(`qf${n}`, 1, null)),
    match("sf1", 2, null),
    match("sf2", 2, null),
    match("final", 3, { winner: 1, loser: 2 }),
  ];

  it("calls the round before the final the semifinal", () => {
    expect(knockoutRound(semis[0]!, semis)).toBe("semifinal");
    expect(knockoutRound(semis[3]!, semis)).toBeNull();
  });

  it("calls the round two before the final the quarterfinal", () => {
    expect(knockoutRound(quarters[0]!, quarters)).toBe("quarterfinal");
    expect(knockoutRound(quarters[4]!, quarters)).toBe("semifinal");
  });

  it("names no round of a group match or of a stage without a final", () => {
    expect(knockoutRound({ ...semis[0]!, groupId: "A" }, semis)).toBeNull();
    expect(knockoutRound(semis[0]!, [semis[0]!])).toBeNull();
  });
});

describe("time zone choices", () => {
  const zones = de.settings.zones;

  it("offers the zones of the page text", () => {
    expect(zoneOptions("Europe/Vienna", zones).map(([id]) => id)).toEqual(Object.keys(zones));
  });

  it("keeps the own zone of a tournament that has another one", () => {
    expect(zoneOptions("Asia/Tokyo", zones)[0]).toEqual(["Asia/Tokyo", "Asia/Tokyo"]);
  });
});
