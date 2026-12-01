import { describe, expect, it } from "vitest";
import { FakeRoom, OrganiserPage, settle } from "./helpers/fake-room";

/**
 * Whatever the order of the answer to a rename, the live updates of the socket and the polls, the
 * organiser page holds the names of the room as soon as it holds the room's version.
 */

const HANG = { id: "fc-nordhang", name: "FC Nordhang" };
const DORF = { id: "sv-musterdorf", name: "SV Musterdorf" };

type Step =
  | "goal"
  | "process"
  | "answer"
  | "frame"
  | "poll"
  | "reload"
  | "land"
  | "otherRenamesDorf"
  | "otherRenamesHang";

function setUp() {
  const room = new FakeRoom([HANG, DORF]);
  const page = new OrganiserPage(room);
  const roomNames = () => Object.fromEntries(room.teams.map((t) => [t.id, t.name]));
  const pageNames = () => Object.fromEntries(page.snap.state.teams.map((t) => [t.id, t.name]));
  const rowNames = () => Object.fromEntries(page.rows);

  const apply = async (step: Step) => {
    if (step === "goal") room.goal();
    else if (step === "process") room.process();
    else if (step === "answer") room.answers.shift()?.();
    else if (step === "frame") {
      const frame = room.frames.shift();
      if (frame) page.receiveSnapshot(frame);
    } else if (step === "poll") page.poll();
    else if (step === "reload") {
      page.holdReads = true;
      void page.reload();
    } else if (step === "land") page.reads.shift()?.();
    else if (step === "otherRenamesDorf") room.renameByOther(DORF.id, "SV Dorfplatz");
    else room.renameByOther(HANG.id, "FC Nordtal");
    await settle();
  };

  /**
   * Runs the steps and checks after each one that a page at the room's version agrees with it,
   * as long as the page shows no change that the room has not answered yet. The page never goes
   * back to a version it held before.
   */
  const run = async (steps: Step[]) => {
    let highest = page.snap.version;
    for (const step of steps) {
      await apply(step);
      expect(page.snap.version, `version of the page after ${step}`).toBeGreaterThanOrEqual(
        highest,
      );
      highest = page.snap.version;
      if (room.idle && page.snap.version === room.version) {
        expect(pageNames(), `names of the page after ${step}`).toEqual(roomNames());
      }
    }
  };
  return { room, page, roomNames, pageNames, rowNames, run, apply };
}

describe("page state and room state at the same version", () => {
  const NEW = { id: HANG.id, name: "FC Nordberg" };

  it.each<[string, Step[]]>([
    ["answer before both live updates", ["goal", "process", "answer", "frame", "frame"]],
    ["answer between the live updates", ["goal", "process", "frame", "answer", "frame"]],
    ["answer after both live updates", ["goal", "process", "frame", "frame", "answer"]],
    ["goal update before the request arrives", ["goal", "frame", "process", "answer", "frame"]],
  ])("keeps the rename when a helper stores a goal during it: %s", async (_order, steps) => {
    const { page, rowNames, run } = setUp();
    const done = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(steps);
    await done;
    expect(rowNames()).toEqual({ [HANG.id]: NEW.name, [DORF.id]: DORF.name });
  });

  it.each<[string, Step[]]>([
    ["poll between goal and rename", ["goal", "poll", "process", "answer"]],
    ["poll after the answer", ["goal", "poll", "process", "answer", "poll"]],
    ["poll before the answer", ["goal", "poll", "process", "poll", "answer"]],
  ])("keeps the rename when the socket is down and the page polls: %s", async (_order, steps) => {
    const { page, rowNames, run } = setUp();
    const done = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(steps);
    await done;
    expect(rowNames()).toEqual({ [HANG.id]: NEW.name, [DORF.id]: DORF.name });
  });

  it.each<[string, Step[]]>([
    ["answer before the live updates", ["otherRenamesDorf", "process", "answer", "frame", "frame"]],
    ["live updates before the answer", ["otherRenamesDorf", "process", "frame", "frame", "answer"]],
    ["answer between", ["otherRenamesDorf", "process", "frame", "answer", "frame"]],
  ])("keeps both renames when another organiser renames another team: %s", async (_o, steps) => {
    const { page, rowNames, run } = setUp();
    const done = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(steps);
    await done;
    expect(rowNames()).toEqual({ [HANG.id]: NEW.name, [DORF.id]: "SV Dorfplatz" });
  });

  it.each<[string, Step[]]>([
    [
      "goal, reload, late frame, answer",
      ["goal", "reload", "process", "frame", "frame", "land", "answer"],
    ],
    [
      "reload read lands after the answer",
      ["goal", "reload", "process", "answer", "frame", "land", "frame"],
    ],
    [
      "reload read lands before the live updates",
      ["goal", "reload", "process", "land", "answer", "frame", "frame"],
    ],
    [
      "poll and reload around a goal",
      ["goal", "poll", "reload", "goal", "frame", "process", "land", "answer"],
    ],
  ])("keeps the rename when a slow read of the state lands late: %s", async (_order, steps) => {
    const { page, rowNames, run } = setUp();
    const done = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(steps);
    page.reads.splice(0).forEach((land) => land());
    await settle();
    await done;
    expect(rowNames()).toEqual({ [HANG.id]: NEW.name, [DORF.id]: DORF.name });
  });

  it("shows the name of the other organiser when both renamed the same team", async () => {
    const { page, rowNames, pageNames, run } = setUp();
    const done = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(["otherRenamesHang", "process", "answer", "frame"]);
    await done;
    expect(rowNames()[HANG.id]).toBe("FC Nordtal");
    expect(pageNames()[HANG.id]).toBe("FC Nordtal");
    expect(page.toasts).toEqual([]);
  });

  it("never shows the first rename again when its undo is refused", async () => {
    const { page, room, rowNames, run } = setUp();
    const first = page.rename({ before: HANG, after: NEW, undoable: true });
    await run(["process", "answer", "frame"]);
    await first;
    await run(["otherRenamesHang", "frame"]);
    const shownBeforeUndo = page.shown.length;
    page.toasts[0]?.action?.run();
    await settle();
    await run(["process", "answer", "frame"]);
    expect(page.shown.slice(shownBeforeUndo)).not.toContain(NEW.name);
    expect(rowNames()[HANG.id]).toBe("FC Nordtal");
    expect(page.snap.version).toBe(room.version);
  });
});
