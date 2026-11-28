import { Hono } from "hono";
import { ConfigError } from "./auth/session";
import { type AppEnv, csrfGuard, jsonError, limitBody, securityHeaders } from "./http";
import { isLocale, messagesFor } from "./i18n";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { helper } from "./routes/helper";
import { publicApi } from "./routes/public";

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

// JSON API, version 1. The UI comes in a later milestone and uses the same routes.
app.route("/api/v1", auth);
app.route("/api/v1", publicApi);
app.route("/api/v1/admin", admin);
app.route("/api/v1/helper", helper);
// A helper link as people share it. The page comes with the UI; until then it is the state.
app.route("/h", helper);
app.get("/h/:token", (c) => c.redirect(`/h/${c.req.param("token")}/state`, 302));

app.get("/", (c) => {
  const lang = c.req.query("lang");
  const locale = isLocale(lang) ? lang : "de";
  const t = messagesFor(locale);
  return c.html(
    <html lang={locale}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <title>{t.app.name}</title>
        <style>{`:root{color-scheme:light;--bg:#fff;--fg:#1a1a1a}body{margin:0;padding:2rem 1rem;background:var(--bg);color:var(--fg);font-family:system-ui,sans-serif}main{max-width:40rem;margin:0 auto}`}</style>
      </head>
      <body>
        <main>
          <h1>{t.app.name}</h1>
          <p>{t.app.tagline}</p>
          <p>{t.app.status}</p>
        </main>
      </body>
    </html>,
  );
});

export default app;
