import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export function CalendarBadge({ day, size = "lg" }: { day: number; size?: "sm" | "lg" }) {
  return (
    <span className={`cw-badge cw-badge--${size}`} aria-hidden="true">
      <span className="cw-badge-bar" />
      <span className="cw-badge-day">{day}</span>
    </span>
  );
}

export function SolidCalendarSourcesIcon({ size = 14, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" width={size} height={size} aria-hidden="true" {...rest}>
      <path
        fillRule="evenodd"
        d="M6 2.5a.85.85 0 0 1 .85.85V4.5h6.3V3.35a.85.85 0 1 1 1.7 0V4.5h.65A2 2 0 0 1 17.5 6.5v9a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h.65V3.35A.85.85 0 0 1 6 2.5ZM4.5 8.5v7h11v-7h-11Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
