// lib/app-url.ts
// The public base URL of the site, with no trailing slash. Payment links, PayPal
// return URLs and the links inside emails are built from it.
//
// Order of preference:
//   1. NEXT_PUBLIC_APP_URL (set this yourself; the most reliable)
//   2. Vercel's own variables (set automatically on Vercel; no protocol in them)
//   3. the host of the current request
//   4. localhost
//
// Background jobs (like sending emails after a payment) have no request, so on
// Vercel make sure NEXT_PUBLIC_APP_URL is set to your real address.
export function getAppUrl(req?: Request): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, "");

  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercelHost) return `https://${vercelHost}`;

  if (req) return new URL(req.url).origin;
  return "http://localhost:3000";
}
