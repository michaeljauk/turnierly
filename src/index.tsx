import { Hono } from "hono";
import { serveVersionedAsset } from "./assets";
import { ConfigError } from "./auth/session";
import { type AppEnv, csrfGuard, jsonError, limitBody, securityHeaders } from "./http";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { helper } from "./routes/helper";
import { theme } from "./pages/theme";
import { oidc } from "./routes/oidc";
import { pages } from "./routes/pages";
import { publicApi } from "./routes/public";
import { vitals } from "./routes/vitals";

export { TournamentRoom } from "./tournament-room";

const app = new Hono<AppEnv>();

app.use("*", securityHeaders);
app.use("*", limitBody);
app.use("*", csrfGuard);

app.onError((error, c) => {
  if (error instanceof ConfigError) return jsonError(c, 500, "config", error.message);
  console.error(error);
  return jsonError(c, 500, "internal", "internal error");
});

app.get("/healthz", (c) => c.text("ok"));
// CSS and JavaScript under the build version, cached for a year (src/assets.ts).
app.get("/v/*", serveVersionedAsset);

// JSON API, version 1. The pages use the same routes.
app.route("/api/v1", auth);
app.route("/api/v1", publicApi);
app.route("/api/v1/admin", admin);
app.route("/api/v1/helper", helper);
// Browser routes of the optional OIDC sign-in. They answer 404 while OIDC is not set up.
app.route("/auth/oidc", oidc);
app.route("/api/v1", vitals);
// Pages come before the `/h` API alias, so `/h/<token>` is the helper page. `/h/<token>/state`
// and the other routes stay aliases of `/api/v1/helper/<token>/...`.
app.route("/", theme);
app.route("/", pages);
app.route("/h", helper);

export default app;
