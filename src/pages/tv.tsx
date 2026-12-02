import type { PageContext } from "./context";
import { Document } from "./layout";
import { type PublicRow, TournamentHeader } from "./tournament-header";

/** The TV view: the plan on a hall screen, split into panels or as one full plan. */
export function TvPage(props: {
  ctx: PageContext;
  row: PublicRow;
  /** The public snapshot as JSON text. */
  snapshotBody: string;
  full: boolean;
  /** The organiser hides the ranking: no tables, the plan takes their place. */
  hidden: boolean;
  /** Absolute address of the public plan, for the QR code. */
  planUrl: string;
}) {
  const { ctx, row, full, hidden } = props;
  const t = ctx.t.plan;
  return (
    <Document
      ctx={ctx}
      title={row.name}
      bodyClass={`tv ${full ? "tv-full" : "tv-split"}`}
      styles={["/css/tv.css"]}
      script="tv.js"
      route="/t/:slug/tv"
      data={{ "turnierwand-snapshot": props.snapshotBody }}
    >
      <main id="main" class="tv-screen">
        <TournamentHeader ctx={ctx} row={row} brand />
        {full ? (
          <div class="tv-body">
            <section class="tv-panel tv-plan" aria-label={t.schedule}>
              <div data-slot="schedule" />
            </section>
          </div>
        ) : (
          <>
            <div class="tv-body" data-slot="hall" data-rotation="off">
              <section class="tv-panel tv-now" data-slot="panel-now" aria-labelledby="tv-now">
                <h2 id="tv-now">{t.nowAndNext}</h2>
                <div data-slot="lanes" />
              </section>
              {hidden ? null : (
                <section
                  class="tv-panel tv-tables"
                  data-slot="panel-tables"
                  aria-labelledby="tv-tables"
                >
                  <h2 id="tv-tables">{t.tables}</h2>
                  <div data-slot="tables" />
                </section>
              )}
              <section
                class="tv-panel tv-plan"
                data-slot="panel-plan"
                aria-labelledby="tv-plan"
                hidden
              >
                <h2 id="tv-plan">{t.schedule}</h2>
                <div data-slot="schedule" />
              </section>
            </div>
            <footer class="tv-foot">
              <ol class="tv-ticker" data-slot="ticker" aria-label={t.liveNow} />
              <div class="tv-foot-row">
                <div class="tv-qr" data-slot="qr" data-url={props.planUrl} />
                <div class="tv-foot-text">
                  <p class="tv-foot-title">{t.tvQrTitle}</p>
                  <p class="tv-foot-name" data-slot="foot-name">
                    {row.name}
                  </p>
                  <p class="tv-foot-url">{displayUrl(props.planUrl)}</p>
                </div>
                <ol class="tv-progress" data-slot="progress" aria-hidden="true" />
              </div>
            </footer>
          </>
        )}
      </main>
    </Document>
  );
}

/** The address without the scheme, as people read it from a screen. */
function displayUrl(url: string): string {
  const { host, pathname, search } = new URL(url);
  return `${host}${pathname}${search}`;
}
