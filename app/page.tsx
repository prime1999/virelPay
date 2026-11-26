// app/page.tsx
//
// The public landing page at "/". Explains Virel in a few seconds and sends
// visitors to sign up. If someone is already logged in, the buttons say
// "Open Virel" and take them straight to the app.
import Link from "next/link";
import { ArrowRight, CalendarCheck, Check, GraduationCap, Link2, MessageSquare, Ticket } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Logo } from "@/components/brand/logo";
import { RevealGroup } from "@/components/brand/reveal-group";

// Shared button styles
const primaryButton =
  "inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4ade80] to-[#16a34a] px-6 text-base font-semibold text-[#052e16] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60";
const ghostButton =
  "inline-flex h-12 items-center justify-center rounded-xl px-6 text-base font-medium text-zinc-300 ring-1 ring-white/10 transition-colors hover:bg-white/[0.05] hover:text-white";

const STEPS = [
  {
    icon: MessageSquare,
    title: "Describe it",
    text: "Tell Virel what you sell and the price, in your own words. No forms, no settings.",
  },
  {
    icon: Link2,
    title: "Share the link",
    text: "You get a payment link and a QR code. Buyers see what they get and what happens next.",
  },
  {
    icon: Check,
    title: "Get paid, delivered",
    text: "Buyers pay with PayPal. Virel hands over the receipt, ticket or access link for you.",
  },
];

const USES = [
  { icon: GraduationCap, title: "Courses and downloads", text: "Instant access link after payment." },
  { icon: Ticket, title: "Event tickets", text: "A QR-code ticket for every seat, with a seat limit." },
  { icon: CalendarCheck, title: "Services and deposits", text: "Collect deposits and bookings with a clear message." },
];

export default async function Home() {
  // Is someone logged in? (Only changes the buttons.)
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const startHref = user ? "/app" : "/auth/sign-up";
  const startLabel = user ? "Open Virel" : "Start for free";

  return (
    <div className="relative min-h-svh overflow-hidden bg-[#0a0d0b]">
      {/* green glows and faint grid behind the page */}
      <div className="pointer-events-none absolute inset-0 [background-image:radial-gradient(ellipse_70%_40%_at_50%_-5%,rgba(74,222,128,0.16),transparent),radial-gradient(ellipse_45%_35%_at_90%_60%,rgba(22,163,74,0.08),transparent)]" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.35] [background-image:linear-gradient(rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] [background-size:64px_64px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />

      <div className="relative mx-auto w-full max-w-6xl px-5 md:px-8">
        {/* top bar */}
        <header className="flex h-20 items-center justify-between">
          <Logo />
          <nav className="flex items-center gap-2">
            {!user && (
              <Link href="/auth/login" className="rounded-lg px-3 py-2 text-sm font-medium text-zinc-300 transition-colors hover:text-white">
                Log in
              </Link>
            )}
            <Link
              href={startHref}
              className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15"
            >
              {startLabel}
            </Link>
          </nav>
        </header>

        {/* hero */}
        <RevealGroup className="pb-16 pt-12 text-center md:pb-24 md:pt-20">
          <p
            data-reveal
            className="mx-auto inline-flex items-center gap-2 rounded-full bg-emerald-400/10 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/20"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> AI payments for sellers
          </p>

          <h1
            data-reveal
            className="mx-auto mt-6 max-w-3xl text-balance font-[family-name:var(--font-serif)] text-5xl leading-[1.05] text-white md:text-7xl"
          >
            Describe what you sell.{" "}
            <span className="bg-gradient-to-r from-[#86efac] to-[#22c55e] bg-clip-text text-transparent">Get paid.</span>
          </h1>

          <p data-reveal className="mx-auto mt-6 max-w-xl text-balance text-lg leading-relaxed text-zinc-400">
            Virel turns a sentence into a payment link, a checkout page and everything after the payment: receipts, tickets and access links.
          </p>

          <div data-reveal className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link href={startHref} className={primaryButton}>
              {startLabel} <ArrowRight className="h-4 w-4" />
            </Link>
            <a href="#how" className={ghostButton}>
              See how it works
            </a>
          </div>

          {/* a static picture of the chat, so visitors see the product at a glance */}
          <div data-reveal className="mx-auto mt-14 max-w-2xl text-left">
            <div className="rounded-3xl border border-white/10 bg-[#0f1411]/90 p-4 shadow-[0_30px_80px_-30px_rgba(74,222,128,0.25)] md:p-6">
              <div className="flex justify-start">
                <div className="max-w-[90%] rounded-2xl bg-white/[0.06] px-4 py-2.5 text-[15px] text-zinc-100 ring-1 ring-white/[0.06]">
                  Sell 40 tickets at $25 for my photography workshop on Saturday.
                </div>
              </div>

              <div className="mt-5 flex gap-3">
                <Logo showName={false} className="mt-0.5 shrink-0 [&>span]:h-7 [&>span]:w-7" />
                <div className="min-w-0 flex-1 space-y-3">
                  <p className="text-[15px] text-zinc-200">Done. Your workshop page is ready as a draft. Want me to publish it?</p>
                  <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-b from-white/[0.05] to-white/[0.02] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-300/80">Event tickets</p>
                        <p className="mt-1 text-lg font-semibold text-white">Photography Workshop</p>
                      </div>
                      <span className="rounded-full bg-zinc-400/10 px-2 py-0.5 text-[11px] text-zinc-300 ring-1 ring-zinc-400/20">draft</span>
                    </div>
                    <p className="mt-2 text-2xl font-semibold text-white">
                      $25.00 <span className="text-sm font-normal text-zinc-400">per ticket</span>
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {["Ticket with QR code", "Receipt", "40 of 40 left"].map((c) => (
                        <span key={c} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 ring-1 ring-white/10">
                          {c}
                        </span>
                      ))}
                    </div>
                    <span className="mt-4 inline-block rounded-lg bg-gradient-to-r from-[#4ade80] to-[#16a34a] px-4 py-2 text-sm font-semibold text-[#052e16]">
                      Publish
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </RevealGroup>

        {/* how it works */}
        <section id="how" className="scroll-mt-24 pb-20 md:pb-28">
          <h2 className="text-center font-[family-name:var(--font-serif)] text-3xl text-white md:text-5xl">How it works</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div key={s.title} className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-6">
                <div className="flex items-center justify-between">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-400/10 text-emerald-300 ring-1 ring-emerald-400/20">
                    <s.icon className="h-5 w-5" />
                  </span>
                  <span className="font-mono text-xs text-zinc-600">0{i + 1}</span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-white">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">{s.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* what you can sell */}
        <section className="pb-20 md:pb-28">
          <h2 className="text-center font-[family-name:var(--font-serif)] text-3xl text-white md:text-5xl">Sell almost anything</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {USES.map((u) => (
              <div key={u.title} className="flex items-start gap-4 rounded-2xl border border-white/[0.08] p-5">
                <u.icon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                <div>
                  <h3 className="font-medium text-white">{u.title}</h3>
                  <p className="mt-1 text-sm text-zinc-400">{u.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* closing call to action */}
        <section className="pb-20">
          <div className="rounded-3xl border border-emerald-400/20 bg-gradient-to-b from-emerald-400/[0.08] to-transparent px-6 py-14 text-center">
            <h2 className="mx-auto max-w-xl text-balance font-[family-name:var(--font-serif)] text-3xl text-white md:text-5xl">
              Your first payment link is one message away.
            </h2>
            <Link href={startHref} className={`${primaryButton} mt-8`}>
              {startLabel} <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>

        <footer className="flex flex-col items-center justify-between gap-2 border-t border-white/[0.06] py-8 text-xs text-zinc-600 sm:flex-row">
          <Logo className="opacity-70" />
          <p>Payments are processed by PayPal. © Virel</p>
        </footer>
      </div>
    </div>
  );
}
