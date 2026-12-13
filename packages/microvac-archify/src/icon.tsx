/** The Archify entry's icon (a magnifier over a stack), drawn with the host's current colour. */
export function ArchifyIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="10" height="7" rx="1" />
      <rect x="3" y="13" width="10" height="7" rx="1" />
      <circle cx="18" cy="17" r="3" />
      <path d="m20.5 19.5 2 2" />
    </svg>
  );
}
