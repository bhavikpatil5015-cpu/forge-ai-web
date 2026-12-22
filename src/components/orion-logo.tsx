import type { SVGProps } from "react";

export function OrionLogo({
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
      viewBox="104 0 112 104"
      fill="none"
      width={size}
      height={Math.round((size * 104) / 112)}
      className={`orion-logo${className ? ` ${className}` : ""}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <g stroke="currentColor" strokeWidth="2.8">
        <ellipse
          cx="160"
          cy="52"
          rx="47"
          ry="28"
          transform="rotate(-38 160 52)"
        />
        <circle cx="160" cy="52" r="32" />
      </g>
      <g fill="currentColor">
        <circle cx="148" cy="60" r="3.5" />
        <circle cx="160" cy="52" r="3.5" />
        <circle cx="172" cy="44" r="3.5" />
      </g>
    </svg>
  );
}
