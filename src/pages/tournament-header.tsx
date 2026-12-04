import { Lockup } from "./brand";
import type { PageContext } from "./context";
import { formatDate } from "./layout";

export interface PublicRow {
  id: string;
  name: string;
  date: string;
  venue: string | null;
}

export function TournamentHeader(props: {
  ctx: PageContext;
  row: PublicRow;
  level?: "h1" | "p";
  /** Show the turnierwand lockup in the header (TV: the hall sees no footer). */
  brand?: boolean;
}) {
  const { ctx, row } = props;
  const Title = props.level ?? "h1";
  return (
    <header class="plan-header">
      <div class="plan-title">
        <Title class="plan-name" data-slot="name">
          {row.name}
        </Title>
        <p class="plan-meta">
          <span data-slot="date">{formatDate(ctx.locale, row.date)}</span>
          {row.venue ? <span data-slot="venue">{row.venue}</span> : <span data-slot="venue" />}
        </p>
        <p class="plan-behind" data-slot="behind" role="status" hidden />
      </div>
      <div class="sponsor" data-slot="sponsor" hidden />
      <p class="connection" data-slot="connection" role="status" aria-live="polite" />
      {props.brand ? (
        <span class="plan-brand">
          <Lockup />
        </span>
      ) : null}
    </header>
  );
}
