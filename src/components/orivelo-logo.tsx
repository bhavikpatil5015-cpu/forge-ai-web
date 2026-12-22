import type { SVGProps } from "react";

export function OriveloLogo({
  size = 24,
  className = "",
  label,
  ...props
}: Omit<SVGProps<SVGSVGElement>, "viewBox" | "fill" | "children"> & {
  size?: number;
  label?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      fill="none"
      width={size}
      height={size}
      className={`orivelo-logo${className ? ` ${className}` : ""}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <g
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="50" cy="50" r="31" />
        <ellipse
          cx="50"
          cy="50"
          rx="44"
          ry="25"
          transform="rotate(-36 50 50)"
        />
      </g>
      <g fill="currentColor" transform="rotate(-36 50 50)">
        <circle cx="37" cy="50" r="3.4" />
        <circle cx="50" cy="50" r="3.4" />
        <circle cx="63" cy="50" r="3.4" />
      </g>
    </svg>
  );
}
