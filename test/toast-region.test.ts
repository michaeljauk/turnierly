import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeDocument, FakeNode } from "./helpers/fake-dom";

/** The toast region is client-only, so a page change that swaps `<body>` drops it. */

async function openPage() {
  vi.resetModules();
  const page = new FakeDocument({ ui: { locale: "de", ui: {} } });
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("location", { pathname: "/admin", search: "" });
  const { toast } = await import("../public/js/toast.js");
  /** The toast texts in the page now. */
  const shown = () => page.body.find((n) => n.classes().includes("toast")).map((n) => n.text());
  return { page, toast, shown };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("toast region and a page change that swaps the body", () => {
  it("shows a toast again after the body swap dropped the region", async () => {
    vi.useFakeTimers();
    const { page, toast, shown } = await openPage();
    toast({ text: "first" });
    expect(shown()).toEqual(["first"]);
    // nav.js morphs <body> to the next page: children the new page does not have are removed.
    page.body.replaceChildren();
    expect(shown()).toEqual([]);
    toast({ text: "second" });
    expect(shown()).toEqual(["second"]);
  });

  it("keeps one region while the page keeps it", async () => {
    vi.useFakeTimers();
    const { page, toast } = await openPage();
    toast({ text: "one" });
    toast({ text: "two" });
    expect(page.body.find((n) => n.classes().includes("toast-region"))).toHaveLength(1);
  });
});
