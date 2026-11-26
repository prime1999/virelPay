// app/api/shop/chat/route.ts
//
// The buyer's chat endpoint on /s/<shop>. PUBLIC: buyers don't log in, so this is
// the part of Virel that anyone on the internet can reach and that spends AI quota.
// It is protected by:
//   * rate limits per IP and per chat (lib/rate-limit.ts)
//   * limits on message length and conversation length
//   * tools that can only touch THIS shop's catalog and THIS buyer's cart, with prices,
//     stock and totals always read from the database
//
// The conversation is NOT stored on the server: the browser sends it with each
// message (the cart IS stored, by chat id, so it survives a refresh). A buyer who
// forges earlier messages gains nothing: money only moves through place_order,
// which reads the real cart.
import { groq } from "@ai-sdk/groq";
import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { allow, clientIp } from "@/lib/rate-limit";
import { getAppUrl } from "@/lib/app-url";
import { getShopBySlug } from "@/lib/shop";
import { createBuyerTools } from "@/lib/shop-tools";
import { buildShopPrompt } from "@/lib/ai/shop-prompt";

export const maxDuration = 60;

const bodySchema = z.object({
  slug: z.string().min(1).max(80),
  chatId: z.string().uuid(),
  messages: z.array(z.any()).min(1).max(60),
});

const MAX_MESSAGE_CHARS = 800;

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const { slug, chatId } = parsed.data;
  const messages = parsed.data.messages as UIMessage[];

  // Reject very long messages (they cost money and are rarely real shopping).
  for (const m of messages) {
    if (m.role !== "user") continue;
    const length = (m.parts ?? []).reduce((n: number, p: any) => n + (p.type === "text" ? String(p.text ?? "").length : 0), 0);
    if (length > MAX_MESSAGE_CHARS) return NextResponse.json({ error: "That message is too long. Please keep it short." }, { status: 413 });
  }

  const db = createAdminClient();

  // Rate limits: 25 messages per 10 minutes per chat, 60 per hour per IP.
  const okChat = await allow(db, `shopchat:chat:${chatId}`, 25, 600);
  const okIp = await allow(db, `shopchat:ip:${clientIp(req)}`, 60, 3600);
  if (!okChat || !okIp) {
    return NextResponse.json({ error: "Too many messages. Please wait a few minutes and try again." }, { status: 429 });
  }

  const shop = await getShopBySlug(db, slug);
  if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
  if (!shop.shop_open) return NextResponse.json({ error: "This shop is closed right now." }, { status: 409 });

  const result = streamText({
    model: groq(process.env.GROQ_MODEL ?? "openai/gpt-oss-120b"),
    system: buildShopPrompt(shop),
    messages: await convertToModelMessages(messages),
    tools: createBuyerTools({ db, shop, chatId, appUrl: getAppUrl(req) }),
    stopWhen: stepCountIs(6),
  });

  return result.toUIMessageStreamResponse({
    sendReasoning: false,
    onError: () => "Sorry, something went wrong. Please try again.",
  });
}
