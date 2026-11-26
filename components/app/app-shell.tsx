// components/app/app-shell.tsx
//
// The frame around the whole seller app, laid out like Claude's chat with an
// extra panel on the right:
//
//   desktop (xl+)   [ sidebar | chat | panel ]
//   tablet  (md)    [ sidebar | chat ]      panel opens as a drawer
//   phone           [ chat ]                sidebar and panel open as drawers
//
// It also shares a few things with the pages inside it through a context:
// open/close the drawers, refresh the panel, and the business name.
// Built with shadcn/ui (Button, ScrollArea, Avatar, Sheet, DropdownMenu, Tooltip).
"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { ChevronsUpDown, LogOut, MessageSquare, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useReveal } from "@/lib/use-reveal";
import { Logo } from "@/components/brand/logo";
import { SidePanel } from "@/components/app/side-panel";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";

export type SessionItem = { id: string; title: string; status: string | null };

// ---------- shared context ----------
type ShellContextValue = {
  businessName: string;
  openSidebar: () => void;
  openPanel: () => void;
  /** Call after the AI answers so the right panel reloads right away. */
  bumpPanel: () => void;
  panelVersion: number;
};
const ShellContext = createContext<ShellContextValue | null>(null);

export function useAppShell() {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useAppShell must be used inside <AppShell>");
  return ctx;
}

// ---------- the shell ----------
export function AppShell({
  businessName,
  email,
  sessions,
  children,
}: {
  businessName: string;
  email: string;
  sessions: SessionItem[];
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelVersion, setPanelVersion] = useState(0);
  const pathname = usePathname();
  const params = useParams<{ id?: string }>();
  const sessionId = params?.id;

  // Close the drawers whenever the seller navigates to another chat.
  useEffect(() => {
    setSidebarOpen(false);
    setPanelOpen(false);
  }, [pathname]);

  const value = useMemo<ShellContextValue>(
    () => ({
      businessName,
      openSidebar: () => setSidebarOpen(true),
      openPanel: () => setPanelOpen(true),
      bumpPanel: () => setPanelVersion((v) => v + 1),
      panelVersion,
    }),
    [businessName, panelVersion],
  );

  return (
    <ShellContext.Provider value={value}>
      <TooltipProvider delayDuration={200}>
        <div className="fixed inset-0 flex bg-[#0a0d0b] text-zinc-100">
          {/* soft green glow behind everything */}
          <div className="pointer-events-none absolute inset-0 [background-image:radial-gradient(ellipse_60%_40%_at_50%_-10%,rgba(74,222,128,0.10),transparent)]" />

          {/* left sidebar (desktop) */}
          <aside className="relative hidden w-72 shrink-0 border-r border-white/[0.06] bg-[#0c100e]/90 md:block">
            <SidebarBody
              businessName={businessName}
              email={email}
              sessions={sessions}
              activeId={sessionId}
            />
          </aside>

          {/* centre: the chat */}
          <main className="relative flex min-w-0 flex-1 flex-col">
            {children}
          </main>

          {/* right panel (wide screens) */}
          <aside className="relative hidden w-[22rem] shrink-0 border-l border-white/[0.06] bg-[#0c100e]/90 xl:block">
            {sessionId && <SidePanel sessionId={sessionId} />}
          </aside>
        </div>

        {/* left drawer (phones) */}
        <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
          <SheetContent
            side="left"
            className="w-[85vw] max-w-xs border-white/10 bg-[#0c100e] p-0 text-zinc-100"
          >
            <SheetTitle className="sr-only">Your chats</SheetTitle>
            <SheetDescription className="sr-only">
              Chat history and account menu
            </SheetDescription>
            <SidebarBody
              businessName={businessName}
              email={email}
              sessions={sessions}
              activeId={sessionId}
            />
          </SheetContent>
        </Sheet>

        {/* right drawer (phones and tablets) */}
        <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
          <SheetContent
            side="right"
            className="w-[92vw] max-w-sm border-white/10 bg-[#0c100e] p-0 text-zinc-100"
          >
            <SheetTitle className="sr-only">Payment page</SheetTitle>
            <SheetDescription className="sr-only">
              Details, orders and activity for this chat's product
            </SheetDescription>
            {sessionId && (
              <SidePanel
                sessionId={sessionId}
                onClose={() => setPanelOpen(false)}
              />
            )}
          </SheetContent>
        </Sheet>
      </TooltipProvider>
    </ShellContext.Provider>
  );
}

// ---------- sidebar ----------
const STATUS_DOT: Record<string, string> = {
  live: "bg-emerald-400",
  paused: "bg-amber-400",
  draft: "bg-zinc-500",
  archived: "bg-zinc-700",
};

function SidebarBody({
  businessName,
  email,
  sessions,
  activeId,
}: {
  businessName: string;
  email: string;
  sessions: SessionItem[];
  activeId?: string;
}) {
  const ref = useReveal<HTMLDivElement>(); // GSAP: items fade in one by one

  return (
    <div ref={ref} className="flex h-full flex-col">
      <div className="px-4 pb-3 pt-4" data-reveal>
        <Logo />
      </div>

      <div className="px-3" data-reveal>
        <Button
          asChild
          className="w-full justify-start gap-2 bg-gradient-to-r from-emerald-400/15 to-emerald-600/10 font-medium text-emerald-200 ring-1 ring-emerald-400/20 hover:from-emerald-400/25 hover:to-emerald-600/15 hover:text-emerald-100"
        >
          <Link href="/app">
            <Plus className="h-4 w-4" /> New chat
          </Link>
        </Button>
      </div>

      <p
        className="px-5 pb-1.5 pt-5 font-mono text-[11px] uppercase tracking-wider text-zinc-500"
        data-reveal
      >
        Recent
      </p>

      <ScrollArea className="min-h-0 flex-1 px-2">
        <nav className="space-y-0.5 pb-2" aria-label="Chats">
          {sessions.length === 0 ? (
            <p className="px-3 py-2 text-sm text-zinc-500" data-reveal>
              Your chats will show up here.
            </p>
          ) : (
            sessions.map((s) => (
              <Link
                key={s.id}
                href={`/app/${s.id}`}
                data-reveal
                aria-current={s.id === activeId ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
                  s.id === activeId
                    ? "bg-white/[0.08] text-white"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200",
                )}
              >
                <MessageSquare className="h-4 w-4 shrink-0 opacity-60" />
                <span className="flex-1 truncate">{s.title}</span>
                {s.status && (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      STATUS_DOT[s.status] ?? STATUS_DOT.draft,
                    )}
                  />
                )}
              </Link>
            ))
          )}
        </nav>
      </ScrollArea>

      <Separator className="bg-white/[0.06]" />
      <div className="p-2" data-reveal>
        <UserMenu businessName={businessName} email={email} />
      </div>
    </div>
  );
}

function UserMenu({
  businessName,
  email,
}: {
  businessName: string;
  email: string;
}) {
  const router = useRouter();

  async function logout() {
    await createClient().auth.signOut();
    router.push("/auth/login");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50">
        <Avatar className="h-8 w-8">
          <AvatarFallback className="bg-gradient-to-br from-[#4ade80] to-[#15803d] text-sm font-semibold text-[#052e16]">
            {businessName.charAt(0).toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-white">
            {businessName}
          </span>
          <span className="block truncate text-xs text-zinc-500">{email}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-zinc-500" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-60 border-white/10 bg-[#121815] text-zinc-100"
      >
        <DropdownMenuItem
          onClick={logout}
          className="cursor-pointer gap-2 focus:bg-white/10 focus:text-white"
        >
          <LogOut className="h-4 w-4" /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
