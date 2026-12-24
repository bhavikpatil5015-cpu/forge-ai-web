/**
 * Clean, lightweight monochrome split-arrow routing symbol for Orivelo Route.
 * Adapts automatically to the active light/dark theme via `currentColor`.
 */
export function RouteIcon({
  size = 16,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="5" cy="12" r="2" />
      <path d="M7 12h4l4-5h4" />
      <path d="M11 12l4 5h4" />
      <path d="M16.5 4.5 19 7l-2.5 2.5" />
      <path d="M16.5 14.5 19 17l-2.5 2.5" />
    </svg>
  );
}
