// lib/supabase/proxy.ts
//
// Runs on every request (called from the root proxy/middleware file).
// It does two jobs:
//   1. Refreshes the Supabase auth session cookie so sellers stay logged in.
//   2. Blocks logged-out visitors from private pages, while leaving the
//      PUBLIC pages open: the buyer's payment pages, tickets and webhooks.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hasEnvVars } from "../utils";

/**
 * Paths anyone can open without logging in.
 *   /auth, /login   sign in / sign up screens
 *   /pay            the buyer's payment page and success page
 *   /t              a ticket page (opened from the QR code)
 *   /api/pay        creates / captures PayPal orders for buyers
 *   /api/webhooks   PayPal calls this itself, so it can't be logged in
 *   /api/fulfillment/sweep   a scheduler calls this; it is protected by CRON_SECRET instead of a login
 *   /plan, /api/plan/pay   the buyer's private payment-plan page and its "Pay now" button
 *   /s, /o, /api/shop/chat, /api/shop/return   the shop: the buyer's chat, their order page, and the PayPal return
 *                          (the seller's own shop endpoints under /api/shop/orders stay private)
 * Everything else (/app, /api/chat, /api/panel) needs a logged-in seller.
 */
const PUBLIC_PREFIXES = ["/auth", "/login", "/pay", "/t", "/api/pay", "/api/webhooks", "/api/fulfillment/sweep", "/plan", "/api/plan/pay", "/s", "/o", "/api/shop/chat", "/api/shop/return"];

function isPublicPath(pathname: string) {
  if (pathname === "/") return true; // the root page redirects by itself
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
  );
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  // If the env vars are not set, skip proxy check. You can remove this
  // once you setup the project.
  if (!hasEnvVars) {
    return supabaseResponse;
  }

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Do not run code between createServerClient and
  // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  // IMPORTANT: If you remove getClaims() and you use server-side rendering
  // with the Supabase client, your users may be randomly logged out.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  if (!user && !isPublicPath(request.nextUrl.pathname)) {
    // API calls get a clean 401 so the chat UI can show a message,
    // instead of being handed the HTML of the login page.
    if (request.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Pages: send the visitor to the login screen.
    const url = request.nextUrl.clone();
    url.pathname = "/auth/login";
    return NextResponse.redirect(url);
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is.
  // If you're creating a new response object with NextResponse.next() make sure to:
  // 1. Pass the request in it, like so:
  //    const myNewResponse = NextResponse.next({ request })
  // 2. Copy over the cookies, like so:
  //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
  // 3. Change the myNewResponse object to fit your needs, but avoid changing
  //    the cookies!
  // 4. Finally:
  //    return myNewResponse
  // If this is not done, you may be causing the browser and server to go out
  // of sync and terminate the user's session prematurely!

  return supabaseResponse;
}
