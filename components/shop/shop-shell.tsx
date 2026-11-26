// components/shop/shop-shell.tsx
// The green glass backdrop for the buyer's shop pages (/s/<shop> and /o/<order>),
// the same glowing orbs as the seller's app (see components/app/app-shell.tsx).
// Server component.
export function ShopShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-svh overflow-hidden bg-[#040906] text-zinc-100">
      {/* glowing green orbs: this is what the glass blurs and refracts */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
        <div className="absolute -left-32 -top-32 h-[26rem] w-[26rem] rounded-full bg-emerald-500/25 blur-[110px]" />
        <div className="absolute -bottom-48 right-[-6rem] h-[30rem] w-[30rem] rounded-full bg-green-600/20 blur-[120px]" />
        <div className="absolute left-[38%] top-[30%] h-72 w-72 rounded-full bg-lime-400/10 blur-[100px]" />
        <div className="absolute inset-0 [background-image:radial-gradient(ellipse_60%_40%_at_50%_-10%,rgba(74,222,128,0.10),transparent)]" />
      </div>
      {children}
    </div>
  );
}
