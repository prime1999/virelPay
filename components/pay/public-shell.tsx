// components/pay/public-shell.tsx
// The dark, green-glow frame around every page a BUYER sees (payment page,
// success page, ticket page). Server component.
import { serif } from "@/lib/fonts";
import { Logo } from "@/components/brand/logo";

export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${serif.variable} relative min-h-svh overflow-hidden bg-[#0a0d0b] text-zinc-100`}>
      <div className="pointer-events-none absolute inset-0 [background-image:radial-gradient(ellipse_70%_45%_at_50%_-10%,rgba(74,222,128,0.14),transparent),radial-gradient(ellipse_50%_40%_at_100%_100%,rgba(22,163,74,0.10),transparent)]" />
      <div className="relative mx-auto flex min-h-svh w-full max-w-5xl flex-col px-5 py-6 md:px-8">
        <header className="flex items-center justify-between">
          <Logo />
          <span className="text-xs text-zinc-500">Secure checkout</span>
        </header>
        <main className="flex flex-1 flex-col justify-center py-10">{children}</main>
        <footer className="pt-4 text-center text-xs text-zinc-600">Payments are processed by PayPal. Powered by Virel.</footer>
      </div>
    </div>
  );
}
