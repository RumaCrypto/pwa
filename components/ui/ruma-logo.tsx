import clsx from "clsx";
import { RUMA_LOGO } from "@/constants/ruma-logo";

/**
 * Ruma brand lockup — inline version of public/logo-full.svg (mark + wordmark).
 * Paths use currentColor so the logo follows the text color; pass
 * `withWordmark={false}` for the bare mark.
 */
export function RumaLogo({
  withWordmark = true,
  className,
}: {
  withWordmark?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox={`0 0 ${withWordmark ? RUMA_LOGO.width : 36.5} ${RUMA_LOGO.height}`}
      className={clsx("h-9 w-auto text-text", className)}
      xmlns="http://www.w3.org/2000/svg"
      fill="currentColor"
      role="img"
      aria-label="Ruma"
    >
      <g transform={`translate(${-RUMA_LOGO.origin.x},${-RUMA_LOGO.origin.y})`}>
        {withWordmark && <path d={RUMA_LOGO.wordmark} />}
        {RUMA_LOGO.mark.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
