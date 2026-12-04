import { describe, expect, it } from "vitest";
import {
  expectedTimes,
  minutesBehind,
  type PlanMatch,
  type PlanSlot,
  wallClock,
  withExpectedTimes,
} from "../../public/js/expected-times.js";
import { overdue } from "../../public/js/overdue.js";

// A plan of 10-minute matches with 2-minute breaks: one slot is 12 minutes.
const DAY = "2027-01-09";
const at = (time: string): string => `${DAY}T${time}`;
const stages = [
  { id: "groups", matchMinutes: 10, pauseMinutes: 2 },
  { id: "finals", matchMinutes: 12, pauseMinutes: 3 },
];
const team = (teamId: string): PlanSlot => ({ kind: "team", teamId });
const winnerOf = (matchNumber: number): PlanSlot => ({
  kind: "placeholder",
  label: { key: "matchWinner", matchNumber },
});

function match(
  number: number,
  time: string,
  [home, away]: [PlanSlot | string, PlanSlot | string],
  extra: Partial<PlanMatch> = {},
): PlanMatch {
  const slot = (s: PlanSlot | string): PlanSlot => (typeof s === "string" ? team(s) : s);
  return {
    id: `m${number}`,
    number,
    stageId: "groups",
    groupId: "A",
    field: 1,
    scheduledAt: at(time),
    status: "scheduled",
    startedAt: null,
    finishedAt: null,
    home: slot(home),
    away: slot(away),
    ...extra,
  };
}

const forecast = (matches: PlanMatch[], now: string) => expectedTimes({ stages, matches }, at(now));

describe("expected times on one field", () => {
  const plan = (first: Partial<PlanMatch> = {}) => [
    match(1, "09:00", ["a", "b"], first),
    match(2, "09:12", ["c", "d"]),
    match(3, "09:24", ["e", "f"]),
  ];

  it("keep the plan while the field is on time", () => {
    const f = forecast(plan({ status: "live", startedAt: at("09:01") }), "09:05");
    expect(f.m2).toEqual({ start: at("09:13"), at: at("09:12"), notBefore: false });
    expect(f.m3?.at).toBe(at("09:24"));
    expect(f.m1).toBeUndefined();
  });

  it("follow a late kick-off: start plus length plus break, rounded up to 5 minutes", () => {
    const f = forecast(plan({ status: "live", startedAt: at("09:10") }), "09:12");
    expect(f.m2).toEqual({ start: at("09:22"), at: at("09:25"), notBefore: false });
    expect(f.m3).toEqual({ start: at("09:34"), at: at("09:35"), notBefore: false });
  });

  it("never lie in the past while a live match runs longer than its time", () => {
    const f = forecast(plan({ status: "live", startedAt: at("09:00") }), "09:16");
    expect(f.m2?.start).toBe(at("09:18"));
    expect(f.m2?.at).toBe(at("09:20"));
  });

  it("start the next match after the recorded final whistle plus the break", () => {
    const f = forecast(
      plan({ status: "final", startedAt: at("09:00"), finishedAt: at("09:21") }),
      "09:21",
    );
    expect(f.m2?.start).toBe(at("09:23"));
    expect(f.m2?.at).toBe(at("09:25"));
  });

  it("move every time of an idle field to now once its planned kick-off passed", () => {
    const f = forecast(plan(), "09:07");
    expect(f.m1?.start).toBe(at("09:07"));
    expect(f.m1?.at).toBe(at("09:10"));
    expect(f.m2?.start).toBe(at("09:19"));
    expect(f.m2?.at).toBe(at("09:20"));
  });

  it("never pull a match before its plan when the field finished early", () => {
    const f = forecast(
      plan({ status: "final", startedAt: at("09:00"), finishedAt: at("09:04") }),
      "09:04",
    );
    expect(f.m2).toEqual({ start: at("09:12"), at: at("09:12"), notBefore: false });
  });

  it("use the plan for matches of a room that recorded no times", () => {
    const live = forecast(plan({ status: "live" }), "09:05");
    expect(live.m2?.start).toBe(at("09:12"));
    const final = forecast(plan({ status: "final" }), "09:05");
    expect(final.m2?.start).toBe(at("09:12"));
  });
});

describe("expected times after a final whistle", () => {
  it("free the field at the recorded end even while now is before the next planned start", () => {
    // Match 1 ended at 09:05, early. At 09:13 the field is ready since 09:07: match 2 keeps 09:14.
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], {
          status: "final",
          startedAt: at("09:00"),
          finishedAt: at("09:05"),
        }),
        match(2, "09:14", ["c", "d"]),
      ],
      "09:13",
    );
    expect(f.m2?.start).toBe(at("09:14"));
  });

  it("free the teams at the recorded end even while now is before the next planned start", () => {
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], {
          status: "final",
          startedAt: at("09:00"),
          finishedAt: at("09:05"),
        }),
        match(2, "09:14", ["a", "d"], { field: 2 }),
      ],
      "09:13",
    );
    expect(f.m2?.start).toBe(at("09:14"));
  });

  it("start the next match now when the field was ready before now", () => {
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], {
          status: "final",
          startedAt: at("09:00"),
          finishedAt: at("09:20"),
        }),
        match(2, "09:12", ["c", "d"]),
      ],
      "09:30",
    );
    expect(f.m2?.start).toBe(at("09:30"));
  });
});

describe("expected times across fields", () => {
  it("let a team that plays late on one field push its next match on another field", () => {
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:15") }),
        match(2, "09:00", ["c", "d"], { field: 2, status: "final", finishedAt: at("09:10") }),
        match(3, "09:12", ["a", "c"], { field: 2 }),
      ],
      "09:16",
    );
    // Field 2 is ready at 09:12, team a only at 09:15 + 10 + 2.
    expect(f.m3?.start).toBe(at("09:27"));
    expect(f.m3?.at).toBe(at("09:30"));
  });

  it("let each field keep its own pace", () => {
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:20") }),
        match(2, "09:00", ["c", "d"], { field: 2, status: "live", startedAt: at("09:00") }),
        match(3, "09:12", ["e", "f"]),
        match(4, "09:12", ["g", "h"], { field: 2 }),
      ],
      "09:20",
    );
    expect(f.m3?.at).toBe(at("09:35"));
    expect(f.m4?.at).toBe(at("09:25"));
  });
});

describe("expected times of the final round", () => {
  const groupRank = (groupId: string): PlanSlot => ({
    kind: "placeholder",
    label: { key: "groupRank", groupId },
  });
  const ko = (number: number, time: string, slots: [PlanSlot, PlanSlot]) =>
    match(number, time, slots, { stageId: "finals", groupId: null });

  it("start a final no earlier than the expected end of its semi-finals plus their break", () => {
    const f = forecast(
      [
        ko(1, "10:00", [team("a"), team("b")]),
        ko(2, "10:00", [team("c"), team("d")]),
        ko(3, "10:30", [winnerOf(1), winnerOf(2)]),
      ].map((m) => (m.number === 1 ? { ...m, status: "live", startedAt: at("10:20") } : m)),
      "10:21",
    );
    // Semi 1 ends 10:32, plus its 3-minute break; semi 2 waits for the field until 10:35.
    expect(f.m2?.start).toBe(at("10:35"));
    expect(f.m3?.start).toBe(at("10:50"));
    expect(f.m3?.notBefore).toBe(true);
  });

  it("show a final round as a lower bound until every deciding group match runs", () => {
    const plan = [
      match(1, "09:00", ["a", "b"], { status: "final", finishedAt: at("09:15") }),
      match(2, "09:12", ["a", "c"], { field: 2 }),
      ko(3, "09:40", [groupRank("A"), groupRank("A")]),
    ];
    expect(forecast(plan, "09:15").m3?.notBefore).toBe(true);
    const running = plan.map((m) =>
      m.number === 2 ? { ...m, status: "live" as const, startedAt: at("09:30") } : m,
    );
    const hard = forecast(running, "09:31").m3;
    expect(hard?.notBefore).toBe(false);
    expect(hard?.start).toBe(at("09:42"));
  });

  it("wait for every group match of a stage for a best-of rank", () => {
    const best: PlanSlot = { kind: "placeholder", label: { key: "bestOfRank", stageId: "groups" } };
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:30") }),
        match(2, "09:00", ["c", "d"], { groupId: "B", field: 2 }),
        ko(3, "09:20", [best, team("e")]),
      ],
      "09:30",
    );
    expect(f.m3?.start).toBe(at("09:42"));
    expect(f.m3?.notBefore).toBe(true);
  });
});

describe("shown expected times", () => {
  const plan = [match(1, "09:00", ["a", "b"]), match(2, "09:08", ["c", "d"])];

  it("show the plan below 5 minutes behind, from 5 minutes the rounded expected time", () => {
    expect(forecast(plan, "09:04").m1?.at).toBe(at("09:00"));
    expect(forecast(plan, "09:05").m1?.at).toBe(at("09:05"));
    // Planned 09:08, expected 09:13: 5 behind, rounded up to the next 5-minute mark.
    const late = forecast(
      [{ ...plan[0]!, status: "live", startedAt: at("09:01") }, plan[1]!],
      "09:02",
    );
    expect(late.m2?.start).toBe(at("09:13"));
    expect(late.m2?.at).toBe(at("09:15"));
  });

  it("move a shown time only forward, and only in steps of at least 5 minutes", () => {
    const shown: string[] = [];
    for (let minute = 0; minute <= 60; minute += 1) {
      const now = new Date(Date.UTC(2027, 0, 9, 9, minute)).toISOString().slice(11, 16);
      shown.push(forecast(plan, now).m2?.at ?? "");
    }
    const changes = shown
      .slice(1)
      .flatMap((value, i) => (value === shown[i] ? [] : [[shown[i]!, value]]));
    expect(changes.length).toBeGreaterThan(5);
    for (const [before, after] of changes) {
      const step = (Date.parse(`${after}Z`) - Date.parse(`${before}Z`)) / 60_000;
      expect(step).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("wall clock of the tournament", () => {
  it("reads an instant in the tournament's timezone, also over a daylight saving change", () => {
    expect(wallClock("2027-03-28T00:59:00Z", "Europe/Vienna")).toBe("2027-03-28T01:59");
    expect(wallClock("2027-03-28T01:00:00Z", "Europe/Vienna")).toBe("2027-03-28T03:00");
    expect(wallClock("2026-10-25T00:30:00Z", "Europe/Vienna")).toBe("2026-10-25T02:30");
    expect(wallClock("2026-10-25T01:30:00Z", "Europe/Vienna")).toBe("2026-10-25T02:30");
    expect(wallClock("2027-01-09T23:30:00Z", "Europe/Vienna")).toBe("2027-01-10T00:30");
  });

  it("gives no time for a timezone the runtime does not know or an invalid instant", () => {
    expect(wallClock("2027-01-09T09:00:00Z", "Mars/Olympus")).toBeNull();
    expect(wallClock("not a time", "Europe/Vienna")).toBeNull();
  });

  it("keeps a forecast after the spring change at or after now", () => {
    const night = [
      match(1, "01:50", ["a", "b"], { scheduledAt: "2027-03-28T01:50" }),
      match(2, "02:02", ["c", "d"], { scheduledAt: "2027-03-28T02:02" }),
    ];
    const started = { ...night[0]!, status: "live" as const, startedAt: "2027-03-28T01:50" };
    const now = wallClock("2027-03-28T01:05:00Z", "Europe/Vienna") as string;
    const f = expectedTimes({ stages, matches: [started, night[1]!] }, now);
    expect(now).toBe("2027-03-28T03:05");
    expect(f.m2?.start).toBe("2027-03-28T03:07");
    expect(f.m2?.at).toBe("2027-03-28T03:10");
  });
});

describe("expected times in a snapshot", () => {
  const snapshot = (showExpectedTimes?: boolean) => ({
    tournament: showExpectedTimes === undefined ? {} : { showExpectedTimes },
    stages,
    matches: [
      match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:15") }),
      match(2, "09:12", ["c", "d"]),
    ],
  });

  it("gives every match that has not started its time, the others none", () => {
    const next = withExpectedTimes(snapshot(), at("09:16"));
    expect(next.matches.map((m) => [m.expectedAt, m.expectedNotBefore])).toEqual([
      [null, false],
      [at("09:30"), false],
    ]);
    expect(minutesBehind(next)).toBe(15);
  });

  it("gives no times when the organiser switched them off or the clock is unknown", () => {
    for (const next of [
      withExpectedTimes(snapshot(false), at("09:16")),
      withExpectedTimes(snapshot(), null),
    ]) {
      expect(next.matches.map((m) => m.expectedAt)).toEqual([null, null]);
      expect(minutesBehind(next)).toBe(0);
    }
  });

  it("rounds how far behind the plan the tournament is down to 5 minutes", () => {
    const behind = (expectedAt: string) =>
      minutesBehind({
        matches: [
          { number: 1, field: 1, status: "scheduled", scheduledAt: at("09:08"), expectedAt },
        ],
      });
    expect(behind(at("09:08"))).toBe(0);
    expect(behind(at("09:15"))).toBe(5);
    expect(behind(at("09:20"))).toBe(10);
    expect(behind(at("09:25"))).toBe(15);
  });
});

describe("how far behind the plan", () => {
  const behind = (matches: PlanMatch[], now: string) =>
    minutesBehind(withExpectedTimes({ tournament: {}, stages, matches }, at(now)));

  it("leaves out a match that stays open earlier in the plan while the hall keeps its plan", () => {
    const matches = [
      match(1, "09:00", ["a", "b"]),
      match(2, "09:12", ["c", "d"], {
        status: "final",
        startedAt: at("09:00"),
        finishedAt: at("09:10"),
      }),
      match(3, "09:24", ["e", "f"], { status: "live", startedAt: at("09:24") }),
    ];
    expect(behind(matches, "09:40")).toBe(0);
  });

  it("says nothing while one of two fields keeps its plan", () => {
    const matches = [
      match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:15") }),
      match(2, "09:12", ["c", "d"]),
      match(3, "09:00", ["e", "f"], {
        field: 2,
        status: "final",
        startedAt: at("09:00"),
        finishedAt: at("09:10"),
      }),
      match(4, "09:12", ["g", "h"], { field: 2 }),
    ];
    expect(behind(matches, "09:16")).toBe(0);
  });

  it("names the smaller delay when two fields run late", () => {
    const matches = [
      match(1, "09:00", ["a", "b"], { status: "live", startedAt: at("09:15") }),
      match(2, "09:12", ["c", "d"]),
      match(3, "09:00", ["e", "f"], { field: 2, status: "live", startedAt: at("09:25") }),
      match(4, "09:10", ["g", "h"], { field: 2 }),
    ];
    expect(behind(matches, "09:26")).toBe(15);
  });
});

describe("a match left open while the hall plays on", () => {
  const minute = (time: string) => Date.parse(`${at(time)}Z`) / 60_000;
  const clock = (minutes: number) => new Date(minutes * 60_000).toISOString().slice(11, 16);
  /** Nine matches on one field, 12 minutes apart from 09:00, played by the plan up to `now`. */
  const onPlan = (now: string, leftOpen: number[]) =>
    Array.from({ length: 9 }, (_, i) => {
      const number = i + 1;
      const time = clock(minute("09:00") + i * 12);
      const teams: [string, string] = [`h${number}`, `a${number}`];
      if (leftOpen.includes(number) || minute(time) >= minute(now))
        return match(number, time, teams);
      if (minute(time) + 10 <= minute(now)) {
        return match(number, time, teams, {
          status: "final",
          startedAt: at(time),
          finishedAt: at(clock(minute(time) + 10)),
        });
      }
      return match(number, time, teams, { status: "live", startedAt: at(time) });
    });
  const shown = (matches: PlanMatch[], now: string) =>
    withExpectedTimes({ tournament: {}, stages, matches }, at(now));
  const final = (number: number, time: string, start: string, end: string, extra = {}) =>
    match(number, time, [`h${number}`, `a${number}`], {
      status: "final",
      startedAt: at(start),
      finishedAt: at(end),
      ...extra,
    });

  it("keeps the plan and a silent late line while the hall keeps its plan", () => {
    for (const now of ["09:36", "09:50", "10:30"]) {
      const next = shown(onPlan(now, [1]), now);
      expect(minutesBehind(next)).toBe(0);
      for (const m of next.matches.filter((x) => x.status === "scheduled" && x.number !== 1)) {
        expect(m.expectedAt).toBe(m.scheduledAt);
      }
    }
  });

  it("shows no expected time for the match left open itself", () => {
    const next = shown(onPlan("09:50", [1, 3]), "09:50");
    const open = next.matches.filter((m) => m.number === 1 || m.number === 3);
    expect(open.map((m) => [m.status, m.expectedAt])).toEqual([
      ["scheduled", null],
      ["scheduled", null],
    ]);
  });

  it("counts an idle field from the plan of its next match, not from the match left open", () => {
    // Match 1 open, 2 and 3 played by the plan, then nobody starts match 4 (planned 09:36).
    const idle = (now: string) =>
      shown(
        [
          match(1, "09:00", ["a", "b"]),
          final(2, "09:12", "09:12", "09:22"),
          final(3, "09:24", "09:24", "09:34"),
          match(4, "09:36", ["c", "d"]),
          match(5, "09:48", ["e", "f"]),
        ],
        now,
      );
    expect(idle("09:36").matches.map((m) => m.expectedAt)).toEqual([
      null,
      null,
      null,
      at("09:36"),
      at("09:48"),
    ]);
    expect(minutesBehind(idle("09:36"))).toBe(0);
    expect(minutesBehind(idle("09:50"))).toBe(10);
    expect(minutesBehind(idle("10:30"))).toBe(50);
  });

  it("stays silent while a live match on plan has a match behind it", () => {
    const matches = [
      match(1, "09:00", ["a", "b"]),
      final(2, "09:12", "09:12", "09:22"),
      match(3, "09:24", ["e", "f"], { status: "live", startedAt: at("09:24") }),
      match(4, "09:36", ["g", "h"]),
    ];
    for (const now of ["09:26", "09:30", "09:34"]) {
      expect(minutesBehind(shown(matches, now))).toBe(0);
    }
  });

  it("names only the real delay of a field that also left a match open", () => {
    const matches = [
      match(1, "09:00", ["a", "b"]),
      final(2, "09:12", "09:12", "09:22"),
      match(3, "09:24", ["e", "f"], { status: "live", startedAt: at("09:34") }),
      match(4, "09:36", ["g", "h"]),
    ];
    const next = shown(matches, "09:35");
    expect(next.matches.find((m) => m.number === 4)?.expectedAt).toBe(at("09:50"));
    expect(minutesBehind(next)).toBe(10);
  });

  it("names the smaller real delay of two fields when one field left a match open", () => {
    // Field 1: match 1 open, match 3 started 5 minutes late. Field 2 runs about 20 minutes late
    // and is still at matches planned before match 3.
    const matches = [
      match(1, "09:00", ["a", "b"]),
      final(2, "09:12", "09:12", "09:22"),
      match(3, "09:24", ["e", "f"], { status: "live", startedAt: at("09:29") }),
      match(4, "09:36", ["g", "h"]),
      match(5, "09:00", ["i", "j"], { field: 2, status: "live", startedAt: at("09:16") }),
      match(6, "09:12", ["k", "l"], { field: 2 }),
    ];
    const next = shown(matches, "09:30");
    const expected = (number: number) => next.matches.find((m) => m.number === number)?.expectedAt;
    expect(expected(4)).toBe(at("09:45"));
    expect(expected(6)).toBe(at("09:35"));
    expect(minutesBehind(next)).toBe(5);
  });

  it("frees the teams of the match left open for their next match on another field", () => {
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"]),
        final(2, "09:12", "09:12", "09:22"),
        final(3, "09:12", "09:12", "09:22", { field: 2 }),
        match(4, "09:24", ["a", "c"], { field: 2 }),
      ],
      "09:24",
    );
    expect(f.m1).toBeUndefined();
    expect(f.m4).toEqual({ start: at("09:24"), at: at("09:24"), notBefore: false });
  });

  it("lets a final wait for a group match left open as a lower bound", () => {
    const groupRank: PlanSlot = { kind: "placeholder", label: { key: "groupRank", groupId: "A" } };
    const f = forecast(
      [
        match(1, "09:00", ["a", "b"]),
        final(2, "09:12", "09:12", "09:22"),
        match(3, "09:24", [groupRank, groupRank], { stageId: "finals", groupId: null }),
      ],
      "09:24",
    );
    // Match 1 cannot end before 09:24 plus its 10 minutes, plus its 2-minute break.
    expect(f.m3).toEqual({ start: at("09:36"), at: at("09:40"), notBefore: true });
  });
});

describe("overdue", () => {
  const stages = [{ id: "groups", matchMinutes: 10 }];
  const live = { status: "live", stageId: "groups", startedAt: "2027-01-09T09:00" };
  const at = (time: string) => overdue({ match: live, stages, now: `2027-01-09T${time}` });

  it("says nothing within the match's time and 5 minutes past it", () => {
    expect(at("09:10")).toBeNull();
    expect(at("09:14")).toBeNull();
  });

  it("is soft from 5 minutes past the length and clear from 10", () => {
    expect(at("09:15")).toEqual({ level: "soft", minutes: 15 });
    expect(at("09:19")).toEqual({ level: "soft", minutes: 19 });
    expect(at("09:20")).toEqual({ level: "clear", minutes: 20 });
    expect(at("09:45")).toEqual({ level: "clear", minutes: 45 });
  });

  it("never guesses: no kick-off, no clock, not live or an unknown stage give nothing", () => {
    const now = "2027-01-09T10:00";
    expect(overdue({ match: { ...live, startedAt: null }, stages, now })).toBeNull();
    expect(overdue({ match: live, stages, now: null })).toBeNull();
    expect(overdue({ match: { ...live, status: "final" }, stages, now })).toBeNull();
    expect(overdue({ match: { ...live, stageId: "other" }, stages, now })).toBeNull();
  });
});
