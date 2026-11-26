// lib/fonts.ts
// The serif font used for big headings (the "Claude-style" greeting, product
// titles on the payment page). It is exposed as the CSS variable --font-serif;
// apply `serif.variable` to a wrapper and use `font-[family-name:var(--font-serif)]`.
import { Instrument_Serif } from "next/font/google";

export const serif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-serif",
});
