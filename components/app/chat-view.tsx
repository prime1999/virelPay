// components/app/chat-view.tsx
//
// The chat screen, in the style of Claude:
//   * a slim header, a centred reading column, a rounded composer at the bottom
//   * answers STREAM in as they're written (Vercel AI SDK `useChat`)
//   * tool results appear as cards (see tool-cards.tsx)
//   * quick-reply chips above the composer suggest the natural next step
//   * a "jump to latest" button appears when you scroll up while Virel is writing
//
// Built with shadcn/ui (Button, Textarea, Tooltip) and animated with GSAP.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ArrowDown, ArrowUp, Menu, PanelRight, Square } from "lucide-react";
import { useReveal } from "@/lib/use-reveal";
import { useAppShell } from "@/components/app/app-shell";
import { MessageView } from "@/components/app/message-view";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

gsap.registerPlugin(useGSAP);

// One-click starting points shown on an empty chat.
const SUGGESTIONS = [
  { label: "Sell a course", text: "I want to sell my web design course for $49 with an instant access link." },
  { label: "Sell event tickets", text: "Sell 40 tickets at $25 each for my photography workshop on Saturday." },
  { label: "Collect a deposit", text: "Collect a $100 deposit when clients book my catering service." },
  { label: "Check my business", text: "How are my sales doing, and is there anything I need to attend to?" },
];

/** Quick replies that fit what was just shown (a draft, a live product, or nothing yet). */
function nextStepChips(messages: UIMessage[]): string[] {
  if (messages.length === 0) return [];
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const product = [...(lastAssistant?.parts ?? [])]
    .reverse()
    .map((p: any) => p.output?.product)
    .find(Boolean);

  if (product?.status === "draft") return ["Publish it", "Change the price", "Add what buyers get"];
  if (product?.status === "live") return ["How are my sales today?", "Anything needing attention?", "Show recent orders"];
  return ["How are my sales today?", "Anything needing attention?"];
}

export function ChatView({ sessionId, initialMessages }: { sessionId: string; initialMessages: UIMessage[] }) {
  const router = useRouter();
  const { businessName, openSidebar, openPanel, bumpPanel } = useAppShell();
  const [draft, setDraft] = useState("");

  // How the browser talks to our server. We send only the newest message and the
  // chat id; the server already has the history (see app/api/chat/route.ts).
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ id, messages }) => ({ body: { id, message: messages[messages.length - 1] } }),
      }),
    [],
  );

  const { messages, sendMessage, status, stop, error } = useChat({
    id: sessionId,
    messages: initialMessages,
    transport,
    // The AI finished: refresh the right panel and the sidebar list.
    onFinish: () => {
      bumpPanel();
      router.refresh();
    },
  });

  const busy = status === "submitted" || status === "streaming";
  const initialCount = useRef(initialMessages.length).current; // loaded history doesn't animate
  const chips = busy || messages.at(-1)?.role !== "assistant" ? [] : nextStepChips(messages);

  // ----- scrolling: follow the answer, unless the seller scrolled up to read -----
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const away = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = away < 120;
    setShowJump(away > 240);
  };
  const jumpToLatest = () => {
    stick.current = true;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight });
  }, [messages, status]);

  // ----- composer -----
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // Grow the box with the text, up to about 8 lines.
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);

  function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    stick.current = true;
    sendMessage({ text: clean });
    setDraft("");
  }

  const title =
    messages
      .find((m) => m.role === "user")
      ?.parts.map((p) => (p.type === "text" ? p.text : ""))
      .join("")
      .trim() || "New chat";

  return (
    <div className="flex h-full flex-col">
      {/* header */}
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-white/[0.04] px-2 md:px-4">
        <Button type="button" variant="ghost" size="icon" onClick={openSidebar} aria-label="Open chats" className="text-zinc-400 hover:bg-white/10 hover:text-white md:hidden">
          <Menu className="h-5 w-5" />
        </Button>
        <Logo showName={false} className="mr-1 md:hidden" />
        <h1 className="min-w-0 flex-1 truncate px-2 text-sm font-medium text-zinc-300">{title}</h1>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon" onClick={openPanel} aria-label="Open payment page details" className="text-zinc-400 hover:bg-white/10 hover:text-white xl:hidden">
              <PanelRight className="h-5 w-5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="border border-white/10 bg-[#1b1f1c] text-zinc-100">Payment page</TooltipContent>
        </Tooltip>
      </header>

      {/* messages */}
      <div className="relative min-h-0 flex-1">
        <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto">
          {messages.length === 0 ? (
            <EmptyState businessName={businessName} onPick={send} />
          ) : (
            <div role="log" aria-live="polite" aria-relevant="additions" className="mx-auto w-full max-w-3xl space-y-7 px-4 pb-10 pt-6">
              {messages.map((m, i) => (
                <MessageView key={m.id} message={m} animate={i >= initialCount} onSend={send} />
              ))}

              {/* "thinking" dots until the first words arrive */}
              {status === "submitted" && (
                <div className="flex items-center gap-3">
                  <Logo showName={false} className="[&>span]:h-7 [&>span]:w-7" />
                  <div className="flex gap-1" aria-label="Virel is thinking">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-400/70" style={{ animationDelay: `${i * 120}ms` }} />
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <p role="alert" className="rounded-xl bg-red-400/10 px-4 py-3 text-sm text-red-200 ring-1 ring-red-400/20">
                  Something went wrong. Please send your message again.
                </p>
              )}
            </div>
          )}
        </div>

        {/* soft fade above the composer */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#0a0d0b] to-transparent" />

        {showJump && (
          <Button
            type="button"
            size="icon"
            variant="secondary"
            onClick={jumpToLatest}
            aria-label="Jump to latest message"
            className="absolute bottom-3 left-1/2 h-9 w-9 -translate-x-1/2 rounded-full border border-white/10 bg-[#1b1f1c] text-zinc-200 shadow-lg hover:bg-[#232925]"
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* composer */}
      <div className="shrink-0 px-3 pb-3 md:px-5 md:pb-5">
        <div className="mx-auto w-full max-w-3xl">
          {chips.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {chips.map((chip) => (
                <Button
                  key={chip}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => send(chip)}
                  className="h-8 rounded-full border-white/10 bg-white/[0.03] px-3 text-xs text-zinc-300 hover:border-emerald-400/40 hover:bg-emerald-400/10 hover:text-white"
                >
                  {chip}
                </Button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
            className="rounded-3xl border border-white/10 bg-[#111713] shadow-[0_10px_40px_-15px_rgba(0,0,0,0.8)] transition-[border-color,box-shadow] focus-within:border-emerald-400/40 focus-within:shadow-[0_0_0_4px_rgba(74,222,128,0.08)]"
          >
            <label htmlFor="message" className="sr-only">
              Message Virel
            </label>
            <Textarea
              id="message"
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends, Shift+Enter makes a new line.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              placeholder="Describe what you sell, or ask how your business is doing…"
              className="max-h-[200px] min-h-[52px] resize-none border-0 bg-transparent px-5 py-4 text-[15px] text-white shadow-none placeholder:text-zinc-500 focus-visible:ring-0"
            />
            <div className="flex items-center justify-between px-3 pb-3 pl-5">
              <p className="hidden text-xs text-zinc-600 sm:block">Enter to send · Shift+Enter for a new line</p>
              <span className="sm:hidden" />
              {busy ? (
                <Button type="button" size="icon" variant="secondary" onClick={() => stop()} aria-label="Stop" className="h-9 w-9 rounded-full bg-white/10 text-white hover:bg-white/20">
                  <Square className="h-3.5 w-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  disabled={!draft.trim()}
                  aria-label="Send message"
                  className="h-9 w-9 rounded-full bg-gradient-to-b from-[#4ade80] to-[#16a34a] text-[#052e16] hover:brightness-110 disabled:opacity-30"
                >
                  <ArrowUp className="h-5 w-5" />
                </Button>
              )}
            </div>
          </form>
          <p className="mt-2 text-center text-xs text-zinc-600">Virel can make mistakes. Check prices before you publish.</p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// The greeting on a chat with no messages yet
// ---------------------------------------------------------------------
function EmptyState({ businessName, onPick }: { businessName: string; onPick: (text: string) => void }) {
  const ref = useReveal<HTMLDivElement>(); // GSAP entrance: items fade in one by one

  // GSAP: the glow behind the logo drifts gently up and down.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.to("[data-orb]", { y: -8, duration: 3, repeat: -1, yoyo: true, ease: "sine.inOut" });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <div ref={ref} className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-4 py-10 text-center">
      <div data-reveal className="relative">
        <div data-orb className="absolute inset-0 -z-10 scale-[2.4] rounded-full bg-emerald-400/25 blur-2xl" />
        <Logo showName={false} className="[&>span]:h-14 [&>span]:w-14 [&>span]:rounded-2xl [&_svg]:h-7 [&_svg]:w-7" />
      </div>

      <h2 data-reveal className="mt-7 text-balance font-[family-name:var(--font-serif)] text-4xl leading-tight text-white md:text-5xl">
        What are you selling today?
      </h2>
      <p data-reveal className="mt-3 max-w-md text-balance text-[15px] leading-relaxed text-zinc-400">
        Tell Virel about it, {businessName}. It sets up the payment page, delivers what buyers paid for, and tells you when something needs you.
      </p>

      <div className="mt-9 grid w-full gap-2.5 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <Button
            key={s.label}
            type="button"
            variant="outline"
            data-reveal
            onClick={() => onPick(s.text)}
            className="h-auto flex-col items-start gap-1.5 whitespace-normal rounded-2xl border-white/[0.08] bg-white/[0.03] p-4 text-left hover:border-emerald-400/30 hover:bg-emerald-400/[0.06]"
          >
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300">{s.label}</span>
            <span className="text-sm font-normal leading-snug text-zinc-300">{s.text}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
