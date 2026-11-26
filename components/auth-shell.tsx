import { cn } from "@/lib/utils";

/**
 * Full-screen dark teal backdrop used by every auth page (sign up, login,
 * forgot password). Wrap the form in it so all of them match.
 *
 * Layout notes (match the reference design):
 *  - the card sits in the centre of the screen
 *  - four guide-line "quadrants" frame it. Each one is a box with two borders
 *    and one rounded inner corner, so the lines run in from the screen edge at
 *    the card's vertical centre and curve up/down into vertical lines.
 *  - frame half-width = card half-width (12rem for max-w-sm) + gap (2.25rem)
 */
const QUADRANT =
  "absolute w-[max(0px,calc(50%_-_14.25rem))] border-teal-300/25";

export function AuthShell({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="relative flex min-h-svh w-full items-center justify-center overflow-hidden bg-[#04181a] p-6">
      {/* base tone: lighter muted teal on the left, fading to near-black */}
      <div className="pointer-events-none absolute inset-0 [background-image:linear-gradient(100deg,rgba(14,74,76,0.85)_0%,rgba(8,44,47,0.55)_40%,rgba(4,24,26,0)_75%)]" />

      {/* soft haze near the top */}
      <div className="pointer-events-none absolute inset-0 [background-image:radial-gradient(ellipse_at_62%_-10%,rgba(45,160,155,0.22),transparent_45%)]" />

      {/* guide lines with rounded joins around the card (hidden on small screens) */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden sm:block"
      >
        {/* top-left */}
        <div
          className={cn(
            QUADRANT,
            "left-0 top-0 h-1/2 rounded-br-[2rem] border-b border-r [mask-image:radial-gradient(ellipse_at_100%_100%,black_25%,transparent_80%)]",
          )}
        />
        {/* bottom-left */}
        <div
          className={cn(
            QUADRANT,
            "left-0 top-[calc(50%_-_1px)] h-[calc(50%_+_1px)] rounded-tr-[2rem] border-r border-t [mask-image:radial-gradient(ellipse_at_100%_0%,black_25%,transparent_80%)]",
          )}
        />
        {/* top-right */}
        <div
          className={cn(
            QUADRANT,
            "right-0 top-0 h-1/2 rounded-bl-[2rem] border-b border-l [mask-image:radial-gradient(ellipse_at_0%_100%,black_25%,transparent_80%)]",
          )}
        />
        {/* bottom-right */}
        <div
          className={cn(
            QUADRANT,
            "right-0 top-[calc(50%_-_1px)] h-[calc(50%_+_1px)] rounded-tl-[2rem] border-l border-t [mask-image:radial-gradient(ellipse_at_0%_0%,black_25%,transparent_80%)]",
          )}
        />
      </div>

      <div className={cn("relative z-10 w-full max-w-sm", className)}>
        {children}
      </div>
    </div>
  );
}
