import type { PageContext } from "./context";

/**
 * The frame of the organiser page for one tournament: a compact header with the tournament state
 * as one badge and the connection apart from it, the way back to the overview, then the step.
 */
export function DetailFrame(props: {
  ctx: PageContext;
  name: string;
  step: string;
  allHref: string;
}) {
  const { ctx } = props;
  return (
    <main id="main" class="page detail">
      <header class="detail-head">
        <p class="crumbs">
          <a href={props.allHref}>{ctx.t.admin.allTournaments}</a>
        </p>
        <div class="detail-title-row">
          <h1 class="detail-title" data-slot="name">
            {props.name}
          </h1>
          <span data-slot="visibility" />
          <span data-slot="connection" class="connection" role="status" aria-live="polite" />
        </div>
      </header>
      <div data-slot="detail-nav" class="detail-nav" />
      <div class="notice" data-slot="notice" role="alert" hidden />
      <section class="step card" data-slot="step" data-step-current={props.step} aria-live="polite">
        <p class="muted">{ctx.t.common.loading}</p>
      </section>
      <noscript>
        <p>{ctx.t.common.noScript}</p>
      </noscript>
    </main>
  );
}
