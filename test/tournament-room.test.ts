import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

it("answers ping() over RPC", async () => {
  const stub = env.TOURNAMENT.get(env.TOURNAMENT.idFromName("fc-example-cup"));
  expect(await stub.ping()).toBe("pong");
});
