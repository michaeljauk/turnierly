import { describe, expect, it } from "vitest";
import { adoptAnswer } from "../public/js/adopt-answer.js";
import { createRenamer, type Team } from "../public/js/team-rename.js";
import { bindTeamRow, type RowInput } from "../public/js/team-row.js";

/** The rename of one team and the team row as the organiser page wires them. */

const OLD: Team = { id: "fc-nordhang", name: "FC Nordhang" };
const NEW: Team = { id: "fc-nordhang", name: "FC Nordberg" };

type Toast = { text: string; action?: { label: string; run: () => void } };

/** A page that records what the rename showed, sent and said. */
function pageWith(answers: ({ version: number } | null)[], storedName = OLD.name) {
  const shown: Team[] = [];
  const sent: { command: Record<string, unknown>; expectedVersion?: number }[] = [];
  const toasts: Toast[] = [];
  const rename = createRenamer({
    write: async (command, options) => {
      sent.push({
        command: command as Record<string, unknown>,
        ...(options?.expectedVersion === undefined
          ? {}
          : { expectedVersion: options.expectedVersion }),
      });
      return answers.shift() ?? null;
    },
    showTeam: (team) => shown.push(team),
    storedTeam: async (id) => ({ id, name: storedName }),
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

  it("puts the stored names back when the room refuses", async () => {
    const page = pageWith([null], "FC Nordhang");
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown).toEqual([NEW, OLD, { id: OLD.id, name: "FC Nordhang" }]);
    expect(page.toasts).toEqual([]);
  });

  it("shows what another organiser stored when the room refuses", async () => {
    const page = pageWith([null], "FC Dritter");
    await page.rename({ before: OLD, after: NEW, undoable: true });
    expect(page.shown.at(-1)).toEqual({ id: OLD.id, name: "FC Dritter" });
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
      expectedVersion: 7,
    });
    expect(page.sent[0]?.expectedVersion).toBeUndefined();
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
    expect(adoptAnswer({ version: 5, marker: "mine" }, { version: 6 })).toEqual({
      snap: { version: 6, marker: "mine" },
      reload: false,
    });
  });

  it("asks for the state when another organiser wrote in between", () => {
    const answered = adoptAnswer({ version: 5, marker: "mine" }, { version: 8 });
    expect(answered.reload).toBe(true);
    expect(answered.snap.version).toBe(5);
  });

  it("keeps a newer version that the live socket delivered", () => {
    expect(adoptAnswer({ version: 9 }, { version: 8 })).toEqual({
      snap: { version: 9 },
      reload: false,
    });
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
