// app/api/chat/route.ts
//
// The real-time chat endpoint, built on the Vercel AI SDK.
//
//   browser (useChat)  --POST {id, message}-->  this route
//   this route: checks login -> loads the chat's history -> asks Groq,
//               letting it call our tools -> STREAMS the answer back
//               -> saves the finished conversation
import { groq } from "@ai-sdk/groq";
import { convertToModelMessages, createIdGenerator, stepCountIs, streamText, type UIMessage } from "ai";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureSession, loadMessages, saveMessages } from "@/lib/chat-store";
import { createTools } from "@/lib/ai/tools";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { getAppUrl } from "@/lib/app-url";

// Allow long answers (tool calls + streaming) on hosts that cap run time.
export const maxDuration = 60;

// The browser sends the chat id and only the NEWEST message. The history
// comes from our own database, so a user can't forge earlier messages.
const bodySchema = z.object({
  id: z.string().uuid(),
  message: z.object({ id: z.string(), role: z.literal("user"), parts: z.array(z.any()) }).passthrough(),
});

export async function POST(req: Request) {
  // 1. Who is asking? (The proxy also blocks logged-out calls, this is a second check.)
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  // 2. Is the request well formed?
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response("Bad request", { status: 400 });
  const { id: sessionId } = parsed.data;
  const newMessage = parsed.data.message as unknown as UIMessage;

  const db = createAdminClient();

  // 3. Seller details: business name for the prompt and their price cap.
  const { data: seller } = await db
    .from("sellers")
    .select("business_name, max_price_cents")
    .eq("id", user.id)
    .single();
  const maxPriceCents: number = seller?.max_price_cents ?? 50_000;

  // 4. Create the chat row on the first message, and refuse someone else's chat id.
  const firstText = newMessage.parts.find((p) => p.type === "text") as { text?: string } | undefined;
  const allowed = await ensureSession(db, {
    id: sessionId,
    sellerId: user.id,
    firstText: firstText?.text ?? "",
  });
  if (!allowed) return new Response("Forbidden", { status: 403 });

  // 5. Full conversation = what we stored + the new message.
  const messages = [...(await loadMessages(db, sessionId)), newMessage];

  // 6. Ask the model. It can call our tools, up to 6 steps in one reply
  //    (for example: create_product -> its result -> a short answer).
  const result = streamText({
    model: groq(process.env.GROQ_MODEL ?? "openai/gpt-oss-120b"),
    system: buildSystemPrompt({
      businessName: seller?.business_name ?? "your business",
      maxPriceUsd: maxPriceCents / 100,
    }),
    messages: await convertToModelMessages(messages),
    tools: createTools({
      sellerId: user.id,
      sessionId,
      appUrl: getAppUrl(req),
      maxPriceCents,
    }),
    stopWhen: stepCountIs(6),
  });

  // Keep generating (and saving) even if the browser tab is closed mid-answer.
  result.consumeStream();

  // 7. Stream the answer to the browser as it is written, then save the chat.
  return result.toUIMessageStreamResponse({
    originalMessages: messages,
    sendReasoning: false, // don't show the model's private "thinking"
    generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
    onFinish: async ({ messages: finished }) => {
      await saveMessages(db, sessionId, finished);
    },
    onError: () => "Sorry, something went wrong while I was answering. Please try again.",
  });
}
