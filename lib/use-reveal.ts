// lib/use-reveal.ts
//
// A tiny GSAP helper for the "premium" feel: every element marked with the
// attribute  data-reveal  inside the container fades in and lifts into place,
// one after another.
//
//   const ref = useReveal<HTMLDivElement>();
//   <div ref={ref}>
//     <h1 data-reveal>Hello</h1>
//     <p data-reveal>World</p>
//   </div>
//
// People who turned on "reduce motion" in their system settings get no animation.
"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

export function useReveal<T extends HTMLElement = HTMLDivElement>() {
  const scope = useRef<T>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(
          "[data-reveal]",
          { opacity: 0, y: 16 },
          {
            opacity: 1,
            y: 0,
            duration: 0.7,
            ease: "power3.out",
            stagger: 0.08,
            clearProps: "transform", // don't leave a transform behind (it can break fixed children)
          },
        );
      });
      return () => mm.revert();
    },
    { scope }, // only look for [data-reveal] inside this container
  );

  return scope;
}
