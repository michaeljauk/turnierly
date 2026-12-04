import { DEFAULT_FIELD_NOUN, fieldLabel } from "../../public/js/fields.js";
import type { PageContext } from "./context";

/** Sample standings on the start page board. Placeholder names only. */
const SAMPLE_TABLE = [
  ["FC Example", 7],
  ["SV Sample", 6],
  ["Union Demo", 3],
  ["SC Muster", 1],
] as const;

/**
 * The hall scoreboard: a sample match, decorative only (`aria-hidden`). On the start page the
 * home digit turns from 1 to 2 once after load (app.css, off for reduced motion). With `sample`
 * the board is still: no live badge, no clock, no animation, and a visible "Example" label.
 */
export function HomeBoard(props: { ctx: PageContext; sample?: boolean }) {
  const { ctx, sample = false } = props;
  const p = ctx.t.plan;
  return (
    <figure class="board" aria-hidden="true">
      <div class="board-top">
        {sample ? (
          <span class="board-sample">{ctx.t.common.sample}</span>
        ) : (
          <span class="live-badge">{p.statusLive}</span>
        )}
        <span>{fieldLabel(ctx.t, DEFAULT_FIELD_NOUN, 1)}</span>
        <span>{ctx.f(ctx.t.groups.groupName, { letter: "A" })}</span>
        {sample ? null : <span class="board-clock">08:12</span>}
      </div>
      <div class="board-score">
        <span class="board-team home">FC Example</span>
        <span class="board-team away">SV Sample</span>
        {sample ? (
          <span class="board-cell home">1</span>
        ) : (
          <span class="board-cell home board-goal">
            <span class="digit-old">1</span>
            <span class="digit-new">2</span>
          </span>
        )}
        <span class="board-colon">
          <span />
          <span />
        </span>
        <span class="board-cell away">1</span>
      </div>
      <div class="board-foot">
        <div class="board-table">
          <p class="board-label">{ctx.f(ctx.t.groups.groupName, { letter: "A" })}</p>
          <ol>
            {SAMPLE_TABLE.map(([name, pts], i) => (
              <li>
                <span class="board-rank">{i + 1}</span>
                <span class="board-name">{name}</span>
                <span class="board-pts">{pts}</span>
              </li>
            ))}
          </ol>
        </div>
        <div class="board-next">
          <p class="board-label">{p.next}</p>
          <p class="board-next-teams">Union Demo - SC Muster</p>
          <p class="board-next-meta">
            <span>10:24</span>
            <span>{fieldLabel(ctx.t, DEFAULT_FIELD_NOUN, 2)}</span>
          </p>
        </div>
      </div>
    </figure>
  );
}
