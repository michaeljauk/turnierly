import { describe, expect, it } from "vitest";
import { publicOrigin } from "../src/http";

const request = new Request("https://hall.example/t/cup/tv?lang=en");

describe("publicOrigin", () => {
  it("uses PUBLIC_URL when it is set, without its path", () => {
    expect(publicOrigin("https://turnierwand.example/app/", request)).toBe(
      "https://turnierwand.example",
    );
  });

  it("uses the origin of the request when PUBLIC_URL is missing or blank", () => {
    expect(publicOrigin(undefined, request)).toBe("https://hall.example");
    expect(publicOrigin("  ", request)).toBe("https://hall.example");
  });

  it("uses the origin of the request when PUBLIC_URL is malformed", () => {
    expect(publicOrigin("not a url", request)).toBe("https://hall.example");
  });
});
