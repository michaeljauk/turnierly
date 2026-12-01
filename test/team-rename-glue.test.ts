import { describe, expect, it } from "vitest";
import { adoptAnswer, createReload, takeNewerSnapshot } from "../public/js/adopt-answer.js";
import { createRenamer, type Team } from "../public/js/team-rename.js";
import { bindTeamRow, type RowInput, showStoredTeam } from "../public/js/team-row.js";
import { actionClick } from "../public/js/toast-action.js";

/** The rename of one team and the team row as the organiser page wires them. */

const OLD: Team = { id: "fc-nordhang", name: "FC Nordhang" };
const NEW: Team = { id: "fc-nordhang", name: "FC Nordberg" };

type Toast = { text: string; action?: { label: string; run: () => void } };

/** A page that records what the rename showed, sent and said. */
function pageWith(answers: ({ version: number } | null)[], storedName?: string) {
  const shown: Team[] = [];
  const sent: {
    command: Record<string, unknown>;
    options: { quiet: boolean; reload: boolean; expectedVersion?: number };
  }[] = [];
  const toasts: Toast[] = [];
  const rename = createRenamer({
    write: async (command, options) => {
      sent.push({ command: command as Record<string, unknown>, options });
      return answers.shift() ?? null;
    },
    showTeam: (team) => shown.push(team),
    storedTeam: async (id) => (storedName === undefined ? undefined : { id, name: storedName }),
    toast: (toast) => toasts.push(toast),
    texts: { renamed: (a, b) => `${a.name} -> ${b.name}`, undo: "Rückgängig", undone: "Zurück" },
  });
  return { rename, shown, sent, toasts };
}

describe("rename on the organiser page", () => {
  it("shows the new names at once and offers the undo after the room accepted", async () => {
    const page = pageWith([{ version: 7 }]);
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown).toEqual([NEW]);
    expect(page.toasts.map((t) => t.text)).toEqual(["FC Nordhang -> FC Nordberg"]);
  });

  it("shows what the room holds when the room refuses, not the names from before", async () => {
    const page = pageWith([null], "FC Nordhang");
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown).toEqual([NEW, { id: OLD.id, name: "FC Nordhang" }]);
    expect(page.toasts).toEqual([]);
  });

  it("shows what another organiser stored when the room refuses", async () => {
    const page = pageWith([null], "FC Dritter");
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown.at(-1)).toEqual({ id: OLD.id, name: "FC Dritter" });
  });

  it("falls back to the names from before only when the room no longer has the team", async () => {
    const page = pageWith([null]);
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown).toEqual([NEW, OLD]);
  });

  it("sends a rename quietly and without a reload of the view", async () => {
    const page = pageWith([{ version: 7 }]);
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.sent[0]).toEqual({
      command: { type: "renameTeam", teamId: OLD.id, name: NEW.name, shortName: null },
      options: { quiet: true, reload: false },
    });
  });

  it("sends the undo with the version the rename returned, not the current one", async () => {
    const page = pageWith([{ version: 7 }, { version: 12 }]);
    await page.rename({ before: OLD, after: NEW, undoable: true });
    const undo = page.toasts[0]?.action;
    expect(undo?.label).toBe("Rückgängig");
    undo?.run();
    await Promise.resolve();
    await Promise.resolve();
    expect(page.sent[1]).toEqual({
      command: { type: "renameTeam", teamId: OLD.id, name: OLD.name, shortName: null },
      options: { quiet: true, reload: false, expectedVersion: 7 },
    });
    expect(page.sent[0]?.options.expectedVersion).toBeUndefined();
  });

  it("says the rename was taken back, without a second undo", async () => {
    const page = pageWith([{ version: 7 }, { version: 8 }]);
    await page.rename({ before: OLD, after: NEW, undoable: true });
    page.toasts[0]?.action?.run();
    await new Promise((resolve) => setTimeout(resolve));
    expect(page.toasts.map((t) => t.text)).toEqual(["FC Nordhang -> FC Nordberg", "Zurück"]);
    expect(page.toasts[1]?.action).toBeUndefined();
  });

  it("sends a rename once for Enter and the blur that follows", async () => {
    const row = rowOf(OLD);
    row.nameInput.type("FC Nordberg");
    row.nameInput.key("Enter");
    row.nameInput.blur();
    expect(row.renames).toEqual([[OLD, NEW]]);
  });

  it("puts the stored names back on Escape and sends nothing", () => {
    const row = rowOf(OLD);
    row.nameInput.type("FC Nord");
    row.nameInput.key("Escape");
    expect(row.nameInput.value).toBe("FC Nordhang");
    expect(row.renames).toEqual([]);
    expect(row.problems.at(-1)).toBeNull();
  });

  it("does not send a name with a problem", () => {
    const row = rowOf(OLD, { problem: "Diesen Namen gibt es schon." });
    row.nameInput.type("FC Nordberg");
    row.nameInput.blur();
    expect(row.renames).toEqual([]);
    expect(row.problems.at(-1)).toBe("Diesen Namen gibt es schon.");
  });
});

describe("answer to a command the page already shows", () => {
  it("takes the version when nobody wrote in between", () => {
    expect(adoptAnswer({ version: 5, marker: "mine" }, { version: 6 }, 5)).toEqual({
      snap: { version: 6, marker: "mine" },
      reload: false,
    });
  });

  it("asks for the state when another organiser wrote in between", () => {
    const answered = adoptAnswer({ version: 5, marker: "mine" }, { version: 8 }, 5);
    expect(answered.reload).toBe(true);
    expect(answered.snap.version).toBe(5);
  });

  it("asks for the state when a live update raised the page version during the request", () => {
    expect(adoptAnswer({ version: 6 }, { version: 7 }, 5).reload).toBe(true);
  });

  it("keeps a newer version that the live socket delivered", () => {
    expect(adoptAnswer({ version: 9 }, { version: 8 }, 8)).toEqual({
      snap: { version: 9 },
      reload: false,
    });
  });
});

describe("newer snapshot", () => {
  it("replaces the held state and says whether the version is new", () => {
    expect(takeNewerSnapshot({ version: 5 }, { version: 6 })).toEqual({
      snap: { version: 6 },
      changed: true,
    });
    expect(takeNewerSnapshot({ version: 6 }, { version: 6 }).changed).toBe(false);
  });

  it("keeps a newer page state when a late live frame is older", () => {
    const held = { version: 9, name: "FC Nordberg" };
    expect(takeNewerSnapshot(held, { version: 6, name: "FC Nordhang" })).toEqual({
      snap: held,
      changed: false,
    });
  });
});

describe("reload", () => {
  it("keeps a newer page state when the read it waited for is older", async () => {
    type Held = { version: number; name: string };
    let held: Held = { version: 5, name: "FC Nordhang" };
    let land: (reply: { status: number; body: Held }) => void = () => {};
    const reload = createReload({
      read: () => new Promise<{ status: number; body: Held }>((resolve) => (land = resolve)),
      getSnap: () => held,
      setSnap: (next) => {
        held = next;
      },
      onUnauthorized: () => {},
    });
    const done = reload();
    held = { version: 8, name: "FC Nordberg" };
    land({ status: 200, body: { version: 6, name: "FC Nordhang" } });
    await done;
    expect(held).toEqual({ version: 8, name: "FC Nordberg" });
  });

  it("takes a read that is not older, and leaves the login to the page on 401", async () => {
    let held = { version: 5 };
    const unauthorized: string[] = [];
    const answers = [
      { status: 200, body: { version: 5, extra: true } },
      { status: 401, body: { version: 0 } },
    ];
    const reload = createReload({
      read: async () => answers.shift() as { status: number; body: { version: number } },
      getSnap: () => held,
      setSnap: (next) => {
        held = next;
      },
      onUnauthorized: () => unauthorized.push("login"),
    });
    await reload();
    expect(held).toEqual({ version: 5, extra: true });
    await reload();
    expect(unauthorized).toEqual(["login"]);
  });
});

describe("toast action", () => {
  it("closes the toast before it runs the action, and runs it once", () => {
    const calls: string[] = [];
    const click = actionClick({
      action: { run: () => calls.push("run") },
      dismiss: () => calls.push("dismiss"),
    });
    click();
    expect(calls).toEqual(["dismiss", "run"]);
  });
});

describe("stored names in a row", () => {
  const rowFields = () => ({ nameInput: { value: "Typed" }, shortInput: { value: "T" } });

  it("writes the stored names and clears the problem of the text typed before", () => {
    const fields = rowFields();
    const problems: (string | null)[] = [];
    showStoredTeam({
      ...fields,
      team: { id: OLD.id, name: OLD.name, shortName: "NOR" },
      focused: null,
      showProblem: (problem) => problems.push(problem),
    });
    expect(fields.nameInput.value).toBe(OLD.name);
    expect(fields.shortInput.value).toBe("NOR");
    expect(problems).toEqual([null]);
  });

  it("leaves the field that has the focus and its problem alone", () => {
    const fields = rowFields();
    const problems: (string | null)[] = [];
    showStoredTeam({
      ...fields,
      team: OLD,
      focused: fields.nameInput,
      showProblem: (problem) => problems.push(problem),
    });
    expect(fields.nameInput.value).toBe("Typed");
    expect(fields.shortInput.value).toBe("");
    expect(problems).toEqual([]);
  });
});

/** An input that behaves like a text field: `change` fires on blur when the value changed. */
function inputOf(value: string): RowInput & {
  type: (text: string) => void;
  key: (key: string) => void;
} {
  const listeners = new Map<string, ((event: { key?: string }) => void)[]>();
  let committed = value;
  const fire = (type: string, event: { key?: string } = {}) =>
    listeners.get(type)?.forEach((listener) => listener(event));
  const field = {
    value,
    addEventListener: (type: string, listener: (event: { key?: string }) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    blur: () => {
      if (field.value === committed) return;
      committed = field.value;
      fire("change");
    },
    type: (text: string) => {
      field.value = text;
      fire("input");
    },
    key: (key: string) => fire("keydown", { key }),
  };
  return field;
}

function rowOf(team: Team, { problem = null }: { problem?: string | null } = {}) {
  const nameInput = inputOf(team.name);
  const shortInput = inputOf(team.shortName ?? "");
  const renames: [Team, Team][] = [];
  const problems: (string | null)[] = [];
  bindTeamRow({
    nameInput,
    shortInput,
    current: () => team,
    problemOf: () => problem,
    showProblem: (shown) => problems.push(shown),
    rename: (before, after) => renames.push([before, after]),
  });
  return { nameInput, shortInput, renames, problems };
}
