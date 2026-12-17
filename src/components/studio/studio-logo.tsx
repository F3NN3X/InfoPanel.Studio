/** The Sidegrid mark (public/favicon.svg): three tiles inside the editor's selection corners, off-white tile with the dark glyph in both modes. */
export function StudioLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="10" fill="#ededf0" />
      <path d="M7 13V9Q7 7 9 7H14M26 7H31Q33 7 33 9V13M33 27V31Q33 33 31 33H26M14 33H9Q7 33 7 31V27" fill="none" stroke="#0c0c0e" strokeWidth="3" strokeLinecap="round" />
      <g fill="#0c0c0e">
        <rect x="12" y="13" width="7" height="14" rx="1.6" />
        <rect x="21" y="13" width="7" height="6" rx="1.6" />
        <rect x="21" y="21" width="7" height="6" rx="1.6" />
      </g>
    </svg>
  );
}
