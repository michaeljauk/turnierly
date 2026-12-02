import { describe, expect, it } from "vitest";
import {
  addressesStale,
  copyText,
  fieldNumbers,
  helperRows,
  retryDelay,
  SHARE_RETRY_MAX_MS,
  SHARE_RETRY_MS,
  sendWay,
  websiteCode,
} from "../public/js/share.js";

const link = (id: string, field?: number, revokedAt: string | null = null) => ({
  id,
  label: field === undefined ? `Link ${id}` : `Feld ${field}`,
  ...(field === undefined ? {} : { field }),
  revokedAt,
});
const url = (linkId: string) => ({ linkId, url: `https://cup.example/h/${linkId}` });

describe("fieldNumbers", () => {
  it("counts up to the most fields a stage uses, and offers one field before any plan", () => {
    expect(fieldNumbers({ stages: [{ fields: 2 }, { fields: 1 }] })).toEqual([1, 2]);
    expect(fieldNumbers({ stages: [] })).toEqual([1]);
  });
});

describe("helperRows", () => {
  it("gives each field its newest working link and lists the rest as older links", () => {
    const links = [link("a", 1), link("b", 1), link("c", 2, "2027-01-09T10:00:00Z"), link("d")];
    const { rows, older } = helperRows({
      fields: [1, 2],
      links,
      urls: [url("a"), url("b"), url("d")],
    });
    expect(rows).toEqual([
      {
        field: 1,
        link: { id: "b", label: "Feld 1", status: "ready", url: "https://cup.example/h/b" },
      },
      { field: 2, link: null },
    ]);
    expect(older.map((o) => o.id)).toEqual(["a", "d"]);
  });

  it("puts an older link that names a field in the older links, not in its field row", () => {
    const { rows, older } = helperRows({
      fields: [1],
      links: [{ id: "x", label: "Feld 1", revokedAt: null }],
      urls: [url("x")],
    });
    expect(rows).toEqual([{ field: 1, link: null }]);
    expect(older.map((o) => o.id)).toEqual(["x"]);
  });

  it("puts a link of a field the plan no longer has among the older links", () => {
    const { rows, older } = helperRows({ fields: [1], links: [link("x", 3)], urls: [url("x")] });
    expect(rows).toEqual([{ field: 1, link: null }]);
    expect(older.map((o) => o.id)).toEqual(["x"]);
  });

  it("calls a link lost only when the server says it cannot show it", () => {
    const { rows } = helperRows({
      fields: [1],
      links: [link("a", 1)],
      urls: [{ linkId: "a", url: null }],
    });
    expect(rows[0]?.link).toMatchObject({ status: "lost", url: null });
  });

  it("calls a link that is missing from the loaded addresses loading, not lost", () => {
    const { rows } = helperRows({
      fields: [1, 2],
      links: [link("a", 1), link("b", 2)],
      urls: [url("b")],
    });
    expect(rows[0]?.link).toMatchObject({ status: "loading", url: null });
    expect(rows[1]?.link).toMatchObject({ status: "ready" });
  });
});

describe("retryDelay", () => {
  it("doubles from the first wait and stops at the longest wait", () => {
    expect(retryDelay(1)).toBe(SHARE_RETRY_MS);
    expect(retryDelay(2)).toBe(SHARE_RETRY_MS * 2);
    expect(retryDelay(20)).toBe(SHARE_RETRY_MAX_MS);
  });
});

describe("addressesStale", () => {
  it("asks for the addresses until they match the working links", () => {
    const links = [link("a", 1), link("b", 2, "2027-01-09T10:00:00Z")];
    expect(addressesStale({ links, urls: null })).toBe(true);
    expect(addressesStale({ links, urls: [url("a")] })).toBe(false);
    expect(addressesStale({ links, urls: [] })).toBe(true);
    expect(addressesStale({ links, urls: [url("a"), url("b")] })).toBe(true);
  });
});

describe("sendWay", () => {
  it("uses the share sheet of the phone where there is one", () => {
    expect(sendWay({ canShare: true, text: "Cup", url: "https://cup.example/t/a" })).toEqual({
      kind: "sheet",
      data: { text: "Cup", url: "https://cup.example/t/a" },
    });
  });

  it("falls back to a WhatsApp link with the text and the address", () => {
    const way = sendWay({ canShare: false, text: "Cup & Co", url: "https://cup.example/t/a" });
    expect(way.kind).toBe("whatsapp");
    const href = new URL(way.kind === "whatsapp" ? way.href : "");
    expect(href.origin).toBe("https://wa.me");
    expect(href.searchParams.get("text")).toBe("Cup & Co\nhttps://cup.example/t/a");
  });
});

describe("copyText", () => {
  it("copies with the clipboard of the browser", async () => {
    const copied: string[] = [];
    const clipboard = { writeText: async (text: string) => void copied.push(text) };
    expect(await copyText({ clipboard, text: "https://cup.example" })).toBe("copied");
    expect(copied).toEqual(["https://cup.example"]);
  });

  it("asks for a long press when there is no clipboard or the browser refuses it", async () => {
    expect(await copyText({ clipboard: undefined, text: "x" })).toBe("byHand");
    const refusing = {
      writeText: async () => {
        throw new DOMException("not allowed", "NotAllowedError");
      },
    };
    expect(await copyText({ clipboard: refusing, text: "x" })).toBe("byHand");
  });
});

const embedDocs = Object.values(
  import.meta.glob<string>("../docs/embed.md", { query: "?raw", import: "default", eager: true }),
)[0] as string;

describe("websiteCode", () => {
  it("carries the marker and the height that docs/embed.md uses, so its resize script finds it", () => {
    const code = websiteCode({ url: "https://cup.example/t/a/embed", title: "Cup" });
    const documented = /<iframe[^]*?><\/iframe>/.exec(embedDocs)?.[0] ?? "";
    expect(documented).toContain("data-turnierwand");
    const heightOf = (html: string) => /height="(\d+)"/.exec(html)?.[1];
    expect(heightOf(code)).toBe(heightOf(documented));
    expect(code).toMatch(/\sdata-turnierwand><\/iframe>$/);
  });

  it("frames the widget and escapes the tournament name", () => {
    const code = websiteCode({ url: "https://cup.example/t/a/embed", title: 'Cup "Halle" <1>' });
    expect(code).toContain('src="https://cup.example/t/a/embed"');
    expect(code).toContain('title="Cup &quot;Halle&quot; &lt;1&gt;"');
    expect(code).toMatch(/^<iframe [^]*><\/iframe>$/);
  });
});
