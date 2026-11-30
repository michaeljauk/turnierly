import type { Direction } from "./theme";

/**
 * The turnierwand marks, one per brand direction. Colours come from classes in app.css, so the
 * club colour and the direction tokens apply. The word "turnierwand" next to the mark is text,
 * set in the display face of the direction.
 *
 * a "Anzeigetafel": a hall scoreboard showing 1:0.
 * b "Pinnwand": a plan sheet with a grid, pinned to the wall.
 * c "Flutlicht": a slanted TV score bug.
 */
export function BrandMark(props: { direction: Direction; size?: number }) {
  const size = props.size ?? 28;
  const common = {
    class: `brand-mark brand-mark-${props.direction}`,
    width: size,
    height: size,
    viewBox: "0 0 32 32",
    "aria-hidden": "true",
    focusable: "false",
  } as const;
  if (props.direction === "a") {
    return (
      <svg {...common}>
        <rect class="mk-ink" x="1" y="5" width="30" height="22" rx="4" />
        <rect class="mk-cell" x="4" y="8.5" width="10" height="15" rx="2" />
        <rect class="mk-cell" x="18" y="8.5" width="10" height="15" rx="2" />
        <circle class="mk-cell" cx="16" cy="13" r="1.3" />
        <circle class="mk-cell" cx="16" cy="19" r="1.3" />
        <path class="mk-digit" d="M7.6 13.2 9.6 11.6V20.4" />
        <rect class="mk-digit" x="20.6" y="11.6" width="4.8" height="8.8" rx="2.4" />
      </svg>
    );
  }
  if (props.direction === "c") {
    return (
      <svg {...common}>
        <path class="mk-ink" d="M7 7h24l-6 18H1Z" />
        <path class="mk-primary" d="M7 7h8L9 25H1Z" />
        <path class="mk-light" d="M17.5 12.5h8M15.8 17.5h8" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect class="mk-sheet" x="5" y="7" width="22" height="22" rx="2.5" />
      <rect class="mk-fill" x="12.3" y="14.3" width="7.4" height="7.4" />
      <path class="mk-grid" d="M12.3 7.8v20.4M19.7 7.8v20.4M5.8 14.3h20.4M5.8 21.7h20.4" />
      <circle class="mk-pin" cx="16" cy="7" r="3.6" />
    </svg>
  );
}

/** Mark and word. */
export function Lockup(props: { direction: Direction; size?: number }) {
  return (
    <>
      <BrandMark direction={props.direction} size={props.size} />
      <span class="wordmark">turnierwand</span>
    </>
  );
}
