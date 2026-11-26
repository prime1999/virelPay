// app/app/page.tsx
//
// "/app" is the "New chat" address. It sends the seller to a brand-new chat id.
// Nothing is saved yet: the chat row is created when the first message is sent,
// so opening "New chat" and leaving doesn't litter the database.
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";

export default function NewChat() {
  redirect(`/app/${randomUUID()}`);
}
