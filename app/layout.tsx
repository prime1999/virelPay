// app/layout.tsx
//
// The root layout: wraps every page in the app. It sets
//   * the page title and description (what shows in browser tabs and link previews)
//   * the fonts (Geist for text, Geist Mono for small labels, a serif for big headings)
//   * the dark theme. Virel is dark-only, so the "dark" class is always on <html>.
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { serif } from "@/lib/fonts";
import "./globals.css";

// Each font becomes a CSS variable (for example --font-geist-sans) that the
// styles below pick up. `display: swap` shows text immediately in a fallback font.
const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"], display: "swap" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });

// Needed so link previews (WhatsApp, Slack, X) can build full image/page URLs.
const siteUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Virel: describe what you sell, get paid",
    template: "%s · Virel", // other pages can set just their own title
  },
  description:
    "Virel is an AI assistant that turns what you sell into a payment link, a checkout page and everything after the payment: receipts, tickets and access links.",
  openGraph: {
    title: "Virel: describe what you sell, get paid",
    description: "Tell Virel what you sell. Get a payment link, a checkout page and automatic delivery.",
    siteName: "Virel",
    type: "website",
  },
};

// Colours the browser's address bar on phones to match the app.
export const viewport: Viewport = {
  themeColor: "#0a0d0b",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      // "dark" turns on the dark variants of shadcn components. The font
      // variables are attached here so every page, drawer and popup can use them.
      className={`dark ${geistSans.variable} ${geistMono.variable} ${serif.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-svh bg-[#0a0d0b] text-zinc-100 antialiased [font-family:var(--font-geist-sans),ui-sans-serif,system-ui,sans-serif]">
        {children}
      </body>
    </html>
  );
}
