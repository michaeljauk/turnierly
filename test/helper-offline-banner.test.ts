import { describe, expect, it } from "vitest";
import { call, setUpCup, signInAs } from "./helpers/api";

/** The offline banner of the helper page stays in view while the helper scrolls. */

const [appCss = ""] = Object.values(
  import.meta.glob<string>("../public/css/app.css", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

/** The declarations of the first rule with exactly this selector. */
const rule = (selector: string) => {
  const at = appCss.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule ${selector}`);
  return appCss.slice(at, appCss.indexOf("}", at));
};

describe("the offline banner", () => {
  it("sits in the sticky top of the helper page with the bar, with today's text", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "offline-banner");
    const html = await (await call(`/h/${token}`)).text();
    const top = /<div class="helper-top">([\s\S]*?)<main/.exec(html)?.[1] ?? "";
    expect(top).toContain('class="helper-bar"');
    expect(top).toMatch(
      /data-slot="offline"[^>]*>\s*Offline\. Eingaben werden gespeichert und gesendet, sobald das Netz zurück ist\./,
    );
    expect(rule(".helper-top")).toMatch(/position:\s*sticky;/);
    expect(rule(".helper-top")).toMatch(/top:\s*0;/);
  });
});
