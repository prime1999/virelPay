// components/brand/reveal-group.tsx
//
// Lets SERVER components use the GSAP reveal animation. Wrap the content in
// <RevealGroup> and mark the children you want animated with data-reveal.
"use client";

import { useReveal } from "@/lib/use-reveal";

export function RevealGroup({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
