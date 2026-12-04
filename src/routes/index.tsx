import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MoreHorizontal, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { campaignsQuery } from "@/lib/queries";
import { deleteCampaign } from "@/lib/campaigns.functions";
import { StatusBadge } from "@/components/Badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useState } from "react";

const search = z.object({ q: z.string().default(""), status: z.string().default("") });
const STATUSES = ["", "draft", "uploaded", "processing", "completed", "failed"];

export const Route = createFileRoute("/")({
  validateSearch: search,
  loaderDeps: ({ search }) => ({ q: search.q, status: search.status }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(campaignsQuery(deps.q, deps.status)),
  head: () => ({
    meta: [
      { title: "Campaigns — roister" },
      { name: "description", content: "Your lead qualification campaigns." },
      { property: "og:title", content: "Campaigns — roister" },
      { property: "og:description", content: "Your lead qualification campaigns." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Could not load campaigns."}</p>,
  notFoundComponent: () => <p>Not found</p>,
});

function Dashboard() {
  const { q, status } = Route.useSearch();
  const navigate = Route.useNavigate();
  const nav = useNavigate();
  const { data } = useSuspenseQuery(campaignsQuery(q, status));
  const qc = useQueryClient();
  const del = useServerFn(deleteCampaign);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const m = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: () => { toast.success("Campaign deleted"); qc.invalidateQueries({ queryKey: ["campaigns"] }); },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
        <Button asChild><Link to="/campaigns/new"><Plus className="size-4" /> Create Campaign</Link></Button>
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input aria-label="Search campaigns" placeholder="Search campaigns" defaultValue={q} className="pl-9"
            onChange={(e) => navigate({ to: ".", search: (p) => ({ ...p, q: e.target.value }), replace: true })} />
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border bg-surface p-1">
          {STATUSES.map((s) => (
            <button key={s || "all"} onClick={() => navigate({ to: ".", search: (p) => ({ ...p, status: s }) })}
              className={`rounded-md px-3 py-1 text-sm capitalize ${status === s ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}>
              {s || "All"}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card shadow-card">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs font-medium text-muted-foreground">
            <tr><th className="px-4 py-3">Campaign Name</th><th className="px-4 py-3">Leads</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="w-12" /></tr>
          </thead>
          <tbody>
            {data.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">No campaigns yet. Create one to upload a lead list and ICP.</td></tr>
            )}
            {data.map((c) => (
              <tr key={c.id} className="cursor-pointer border-t hover:bg-surface" onClick={() => nav({ to: "/campaigns/$id", params: { id: c.id } })}>
                <td className="px-4 py-3 font-medium">{c.name}</td>
                <td className="px-4 py-3 tabular-nums">{c.leads.toLocaleString()}</td>
                <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
                <td className="px-4 py-3 text-muted-foreground">{format(new Date(c.createdAt), "MMM d, yyyy")}</td>
                <td className="px-2" onClick={(e) => e.stopPropagation()}>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem asChild><Link to="/campaigns/$id" params={{ id: c.id }}>View</Link></DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onSelect={() => setToDelete({ id: c.id, name: c.name })}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>This removes the campaign, its leads, prompts and results. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => toDelete && m.mutate(toDelete.id)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
