// components/app/markdown.tsx
// Renders the AI's text. The AI may use **bold**, lists and links, so we turn
// that markdown into styled HTML that fits the dark theme.
"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-zinc-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5 marker:text-emerald-400/70">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5 marker:text-emerald-400/70">{children}</ol>,
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer" className="text-emerald-300 underline underline-offset-4 hover:text-emerald-200">
              {children}
            </a>
          ),
          code: ({ children }) => (
            <code className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[13px] text-emerald-200">{children}</code>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
