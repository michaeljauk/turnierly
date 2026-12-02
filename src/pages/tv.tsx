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
  /** The organiser hides the ranking: no tables, the schedule takes their place. */
  hidden: boolean;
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
          <div class="tv-body">
            <section class="tv-panel tv-tables" aria-labelledby="tv-tables">
              <h2 id="tv-tables">{hidden ? t.schedule : t.tables}</h2>
              {hidden ? <div data-slot="schedule" /> : <div data-slot="tables" />}
            </section>
            <section class="tv-panel tv-side">
              <h2>{t.liveNow}</h2>
              <div data-slot="live" />
              <h2>{t.next}</h2>
              <div data-slot="next" />
              <h2>{t.results}</h2>
              <div data-slot="recent" />
            </section>
          </div>
        )}
      </main>
    </Document>
  );
}
