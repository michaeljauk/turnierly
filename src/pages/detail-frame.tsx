import type { Direction } from "../../public/js/detail/structure.js";
import type { PageContext } from "./context";

/**
 * The frame of the organiser page in the layout prototypes (`?direction=a|b|c`): a compact
 * header with the tournament state as one badge and the connection apart from it, then the
 * places the direction module fills: navigation above the step, actions below it.
 */
export function DetailFrame(props: {
  ctx: PageContext;
  name: string;
  step: string;
  direction: Exclude<Direction, "current">;
  allHref: string;
}) {
  const { ctx } = props;
  return (
    <main id="main" class={`page wizard detail direction-${props.direction}`}>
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
      <div data-slot="detail-footer" class="detail-footer" />
      <noscript>
        <p>{ctx.t.common.noScript}</p>
      </noscript>
    </main>
  );
}
