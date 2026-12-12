import { LOGO_CUT, LOGO_VIEWBOX } from "@/lib/logo-paths";

/** The Slice logo. One path, currentColor: off-white on dark, ink on light. */
export function Logo({ className, navTarget = false }: { className?: string; navTarget?: boolean }) {
  return (
    <svg
      viewBox={LOGO_VIEWBOX}
      role="img"
      aria-label="slice"
      className={className}
      {...(navTarget ? { "data-slice-logo": "" } : {})}
    >
      <path fill="currentColor" d={LOGO_CUT} />
    </svg>
  );
}
