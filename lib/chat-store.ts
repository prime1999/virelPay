// lib/chat-store.ts
//
// Saves and loads chats in the database. Server only.
//   chat_sessions  one row per chat (the sidebar list)
//   messages       one row per message; `content` holds the whole AI SDK
//                  UIMessage as JSON (text parts AND tool results), so a
//                  reloaded chat looks exactly like it did live.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { UIMessage } from "ai";

/**
 * Makes sure the chat row exists and belongs to this seller.
 * Returns false if the id is already used by someone else's chat.
 */
export async function ensureSession(
  db: SupabaseClient,
  args: { id: string; sellerId: string; firstText: string },
): Promise<boolean> {
  const { data: existing } = await db
    .from("chat_sessions")
    .select("id, seller_id")
    .eq("id", args.id)
    .maybeSingle();

  if (existing) return existing.seller_id === args.sellerId;

  // New chat: its title is the start of the first message.
  const title = args.firstText.replace(/\s+/g, " ").trim().slice(0, 60) || "New chat";
  const { error } = await db
    .from("chat_sessions")
    .insert({ id: args.id, seller_id: args.sellerId, title });
  return !error;
}

/** All messages of a chat, oldest first. */
export async function loadMessages(db: SupabaseClient, sessionId: string): Promise<UIMessage[]> {
  const { data } = await db
    .from("messages")
    .select("content")
    .eq("session_id", sessionId)
    .order("id", { ascending: true });
  return (data ?? []).map((row) => row.content as UIMessage);
}

/**
 * Replaces the stored messages of a chat with the full, final list.
 * Simple and safe to repeat: chats are short, so rewriting them is cheap.
 */
export async function saveMessages(db: SupabaseClient, sessionId: string, messages: UIMessage[]) {
  const rows = messages
    .filter((m) => m.role === "user" || m.role === "assistant") // the table only allows these roles
    .map((m) => ({ session_id: sessionId, role: m.role, content: m }));

  await db.from("messages").delete().eq("session_id", sessionId);
  if (rows.length) await db.from("messages").insert(rows);

  // Bumps updated_at so the chat jumps to the top of the sidebar.
  await db.from("chat_sessions").update({ updated_at: new Date().toISOString() }).eq("id", sessionId);
}
