// components/app/activity-tab.tsx
//
// The "Activity" tab: a history of what happened in the seller's business, newest first,
// grouped by day, with an icon for each kind of event and filter chips.
//   Money     payments, installments, withdrawals
//   Orders    shop orders paid and moved along
//   Emails    emails sent, reminders
//   Changes   what the seller created or changed (payment pages, shop, items, settings)
//   Problems  failed payments or deliveries, warnings
//
// Entries come from the activity_log table. They are written by the SQL functions
// (payments, withdrawals), lib/fulfillment.ts, lib/shop-notify.ts and by logActivity()
// calls in the AI tools (lib/activity.ts). To show a NEW kind of event, add its kind to
// KINDS below (an unknown kind still shows, with a default icon and the "Changes" filter).
"use client";

import { useState } from "react";
import { AlertTriangle, Bell, Check, Mail, Package, Pencil, Send, Settings, ShoppingBag, Store, Ticket, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Group = "money" | "orders" | "emails" | "changes" | "problems";
type Entry = { id: number; kind: string; message: string; created_at: string };

const KINDS: Record<string, { group: Group; icon: LucideIcon }> = {
  // money
  payment_completed: { group: "money", icon: Wallet },
  installment_paid: { group: "money", icon: Wallet },
  plan_started: { group: "money", icon: Wallet },
  plan_completed: { group: "money", icon: Check },
  withdrawal_requested: { group: "money", icon: Send },
  withdrawal_paid: { group: "money", icon: Check },
  // orders
  shop_order_paid: { group: "orders", icon: ShoppingBag },
  shop_order_updated: { group: "orders", icon: Package },
  ticket_checked_in: { group: "orders", icon: Ticket },
  // emails
  email_sent: { group: "emails", icon: Mail },
  reminder_sent: { group: "emails", icon: Bell },
  reminders_requested: { group: "emails", icon: Bell },
  // changes (what the seller did)
  product_created: { group: "changes", icon: Pencil },
  product_updated: { group: "changes", icon: Pencil },
  product_published: { group: "changes", icon: Check },
  product_paused: { group: "changes", icon: Pencil },
  shop_created: { group: "changes", icon: Store },
  shop_items_added: { group: "changes", icon: Package },
  shop_item_updated: { group: "changes", icon: Package },
  shop_item_removed: { group: "changes", icon: Package },
  shop_updated: { group: "changes", icon: Store },
  settings_updated: { group: "changes", icon: Settings },
  delivery_retried: { group: "changes", icon: Send },
  // problems
  fulfillment_failed: { group: "problems", icon: AlertTriangle },
  payment_failed: { group: "problems", icon: AlertTriangle },
  reminder_failed: { group: "problems", icon: AlertTriangle },
  withdrawal_failed: { group: "problems", icon: AlertTriangle },
  warning: { group: "problems", icon: AlertTriangle },
};

function info(kind: string): { group: Group; icon: LucideIcon } {
  if (KINDS[kind]) return KINDS[kind];
  return { group: kind.includes("failed") ? "problems" : "changes", icon: kind.includes("failed") ? AlertTriangle : Pencil };
}

const FILTERS: { id: "all" | Group; label: string }[] = [
  { id: "all", label: "All" },
  { id: "money", label: "Money" },
  { id: "orders", label: "Orders" },
  { id: "emails", label: "Emails" },
  { id: "changes", label: "Changes" },
  { id: "problems", label: "Problems" },
];

const TONE: Record<Group, string> = {
  money: "text-emerald-300",
  orders: "text-lime-300",
  emails: "text-sky-300",
  changes: "text-zinc-300",
  problems: "text-red-300",
};

/** "Today", "Yesterday" or "Mon, Nov 9" */
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function ActivityTab({ activity }: { activity: Entry[] }) {
  const [filter, setFilter] = useState<"all" | Group>("all");

  const shown = filter === "all" ? activity : activity.filter((a) => info(a.kind).group === filter);

  // Group the (already newest-first) entries by day.
  const days: { label: string; entries: Entry[] }[] = [];
  for (const a of shown) {
    const label = dayLabel(a.created_at);
    const last = days[days.length - 1];
    if (last && last.label === label) last.entries.push(a);
    else days.push({ label, entries: [a] });
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter activity">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              "h-7 rounded-full border px-3 text-[11px] transition-colors",
              filter === f.id ? "border-emerald-300/40 bg-emerald-400/15 text-white" : "border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-zinc-400">{activity.length === 0 ? "Nothing yet. What you create, what Virel does, payments and emails will be listed here." : "Nothing in this group yet."}</p>
      ) : (
        <div className="space-y-5">
          {days.map((day) => (
            <section key={day.label}>
              <h3 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">{day.label}</h3>
              <ol className="space-y-3">
                {day.entries.map((a) => {
                  const { group, icon: Icon } = info(a.kind);
                  return (
                    <li key={a.id} className="flex items-start gap-3">
                      <span className={cn("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/[0.1] bg-gradient-to-b from-white/[0.14] to-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]", TONE[group])}>
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className={cn("text-[13px] leading-snug", group === "problems" ? "text-red-200" : "text-zinc-200")}>{a.message}</p>
                        <p className="mt-0.5 text-[11px] text-zinc-500">{new Date(a.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
