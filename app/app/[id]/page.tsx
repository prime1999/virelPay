// app/app/[id]/page.tsx
//
// One chat. Loads its saved messages (if any) and shows the chat screen.
import { notFound } from "next/navigation";
import type { UIMessage } from "ai";
import { createClient } from "@/lib/supabase/server";
import { ChatView } from "@/components/app/chat-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  // Read with the seller's own login: row-level security only returns their own messages.
  const supabase = await createClient();
  const { data } = await supabase
    .from("messages")
    .select("content")
    .eq("session_id", id)
    .order("id", { ascending: true });

  const initialMessages = (data ?? []).map((row) => row.content as UIMessage);

  // key={id} makes React start a fresh chat when the seller switches chats.
  return <ChatView key={id} sessionId={id} initialMessages={initialMessages} />;
}
