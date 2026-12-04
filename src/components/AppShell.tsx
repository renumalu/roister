import { Link } from "@tanstack/react-router";
import { Layers, Settings } from "lucide-react";
import type { ReactNode } from "react";

export function AppShell({ children }: { children: ReactNode }) {
  const item = "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground";
  return (
    <div className="flex min-h-screen bg-background font-sans text-foreground">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r bg-sidebar px-3 py-5 md:flex">
        <Link to="/" className="mb-6 px-3 text-xl font-bold tracking-tight">roister</Link>
        <nav className="flex flex-col gap-1">
          <Link to="/" className={item} activeProps={{ className: "bg-accent text-accent-foreground" }} activeOptions={{ exact: false, includeSearch: false }}>
            <Layers className="size-4" /> Campaigns
          </Link>
          <Link to="/settings" className={item} activeProps={{ className: "bg-accent text-accent-foreground" }}>
            <Settings className="size-4" /> Settings
          </Link>
        </nav>
        <p className="mt-auto px-3 text-xs text-muted-foreground">Lead List Qualification</p>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center gap-4 border-b px-4 py-3 md:hidden">
          <Link to="/" className="font-bold">roister</Link>
          <Link to="/" className="text-sm text-muted-foreground">Campaigns</Link>
          <Link to="/settings" className="text-sm text-muted-foreground">Settings</Link>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">{children}</main>
      </div>
    </div>
  );
}
