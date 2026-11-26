/** Frosted glass card (sits over the glowing green background). */
export const glass =
  "border border-white/[0.09] bg-white/[0.045] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.10),0_20px_50px_-24px_rgba(0,0,0,0.9)]";

/** A stronger glass for big surfaces (sidebar, chat panel, sheets). */
export const glassStrong =
  "border border-white/[0.11] bg-white/[0.06] backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_0_40px_rgba(74,222,128,0.025),0_30px_70px_-30px_rgba(0,0,0,0.95)]";

/** Hover for glass cards: lifts up and picks up a green glow. */
export const glassLift =
  "transition-all duration-200 hover:-translate-y-1 hover:border-emerald-300/30 hover:bg-emerald-400/[0.08] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_24px_44px_-20px_rgba(34,197,94,0.5)] active:translate-y-0";

/** A recessed (pressed-in) field, like the search box. */
export const inset =
  "border border-white/[0.07] bg-black/30 shadow-[inset_0_2px_8px_rgba(0,0,0,0.55),0_1px_0_rgba(255,255,255,0.05)]";

/**
 * The main green button: glossy gradient with a solid "edge" underneath, so it
 * looks raised. It sinks 3px when pressed.
 */
export const btn3d =
  "border-0 bg-gradient-to-b from-[#a7f3c0] via-[#34d36a] to-[#15a34a] font-semibold text-[#03240f] " +
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.7),inset_0_-2px_0_rgba(0,0,0,0.15),0_4px_0_0_#0b5f2a,0_14px_26px_-8px_rgba(34,197,94,0.65)] " +
  "transition-all duration-150 hover:-translate-y-px hover:brightness-110 " +
  "active:translate-y-[3px] active:shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(0,0,0,0.15),0_1px_0_0_#0b5f2a,0_5px_10px_-4px_rgba(34,197,94,0.5)] " +
  "disabled:pointer-events-none disabled:opacity-45 disabled:saturate-50";

/** A small raised glass button (icon buttons). */
export const btnGlass3d =
  "border border-white/[0.12] bg-gradient-to-b from-white/[0.14] to-white/[0.04] text-zinc-200 " +
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_3px_0_0_rgba(0,0,0,0.45),0_8px_16px_-8px_rgba(0,0,0,0.8)] " +
  "transition-all duration-150 hover:text-white hover:brightness-125 active:translate-y-[2px] " +
  "active:shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_1px_0_0_rgba(0,0,0,0.45)]";

/** A raised green tile for icons (logo tile, card icons). */
export const tile3d =
  "bg-gradient-to-b from-white/[0.18] to-white/[0.03] border border-white/[0.12] " +
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_14px_-6px_rgba(0,0,0,0.85)]";
