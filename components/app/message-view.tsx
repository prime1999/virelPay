// components/app/message-view.tsx
//
// One message in the chat. The seller's messages sit in a soft bubble; Virel's
// answers are plain text with a small avatar and a copy button that appears on
// hover. An answer is made of "parts": text, and tool results shown as cards.
"use client";

import { useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import type { UIMessage } from "ai";
import { Check, Copy } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Markdown } from "@/components/app/markdown";
import { ToolPart, type ToolPartLike } from "@/components/app/tool-cards";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

gsap.registerPlugin(useGSAP);

export function MessageView({
  message,
  animate,
  onSend,
}: {
  message: UIMessage;
  animate: boolean; // true only for messages that appear live (not for a reloaded history)
  onSend: (text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  // GSAP: new messages ease in from below.
  useGSAP(
    () => {
      if (!animate) return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(ref.current, { opacity: 0, y: 14, duration: 0.5, ease: "power2.out", clearProps: "transform" });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  const text = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("\n")
    .trim();

  // ----- the seller's message -----
  if (message.role === "user") {
    return (
      <div ref={ref} className="flex justify-start">
        <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-tl-md bg-white/[0.07] px-4 py-2.5 text-[15px] leading-relaxed text-zinc-100 ring-1 ring-white/[0.06]">
          {text}
        </div>
      </div>
    );
  }

  // ----- Virel's answer -----
  return (
    <div ref={ref} className="group flex gap-3">
      <Logo showName={false} className="mt-0.5 shrink-0 [&>span]:h-7 [&>span]:w-7" />
      <div className="min-w-0 flex-1 space-y-3">
        {message.parts.map((part, i) => {
          if (part.type === "text") return part.text.trim() ? <Markdown key={i} text={part.text} /> : null;
          if (part.type.startsWith("tool-")) return <ToolPart key={i} part={part as unknown as ToolPartLike} onSend={onSend} />;
          return null; // ignore anything else (reasoning, step markers)
        })}

        {text && (
          <div className="-ml-2 h-7 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Copy answer"
                  className="h-7 w-7 text-zinc-500 hover:bg-white/10 hover:text-white"
                  onClick={async () => {
                    await navigator.clipboard.writeText(text);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent className="border border-white/10 bg-[#1b1f1c] text-zinc-100">{copied ? "Copied" : "Copy"}</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>
    </div>
  );
}
