import { Hono } from "hono";
import { isLocale, messagesFor } from "./i18n";

export { TournamentRoom } from "./tournament-room";

const app = new Hono<{ Bindings: Env }>();

app.get("/healthz", (c) => c.text("ok"));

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
