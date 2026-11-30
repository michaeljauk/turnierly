/**
 * The turnierwand mark: a hall scoreboard showing 1:0. Colours come from classes in app.css. The
 * word "turnierwand" next to the mark is text, set in the display face.
 */
export function BrandMark(props: { size?: number }) {
  const size = props.size ?? 28;
  return (
    <svg
      class="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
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

/** Mark and word. */
export function Lockup(props: { size?: number }) {
  return (
    <>
      <BrandMark size={props.size} />
      <span class="wordmark">turnierwand</span>
    </>
  );
}
