import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { keepPreviousData } from "@tanstack/react-query";
import { z } from "zod";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { leadsQuery } from "@/lib/queries";
import { FitBadge, LEAD_STATUS_LABEL, LeadStatus } from "@/components/Badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";

const searchSchema = z.object({
  page: z.number().default(1), q: z.string().default(""),
  cf: z.string().default(""), tf: z.string().default(""), st: z.string().default(""),
});

export const Route = createFileRoute("/campaigns/$id/leads")({
  validateSearch: searchSchema,
  component: Leads,
});

const FIT_OPTS = [["", "All"], ["fit", "Fit"], ["no_fit", "No Fit"], ["insufficient_data", "Unclear"], ["pending", "Not scored"]];

function Leads() {
  const { id } = Route.useParams();
  const s = Route.useSearch();
  const navigate = Route.useNavigate();
  const page = Math.max(1, s.page);
  const { data, isFetching, error } = useQuery({ ...leadsQuery(id, { page, search: s.q, companyFit: s.cf, titleFit: s.tf, status: s.st }), placeholderData: keepPreviousData });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const set = (patch: Partial<z.infer<typeof searchSchema>>) => navigate({ to: ".", search: (p) => ({ ...p, page: 1, ...patch }), replace: true });
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 50));
  const rows = data?.rows ?? [];
  // A page past the end (old link, filters narrowed) jumps back to the last page.
  useEffect(() => { if (data && page > pages) navigate({ to: ".", search: (p) => ({ ...p, page: pages }), replace: true }); }, [data, page, pages, navigate]);
  const allSel = rows.length > 0 && rows.every((r) => selected.has(r.id));

  const sel = "rounded-md border bg-background px-2 py-1.5 text-xs";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-60">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input aria-label="Search leads" placeholder="Search email, name, company" defaultValue={s.q} className="h-9 pl-8 text-sm" onChange={(e) => set({ q: e.target.value })} />
        </div>
        <label className="text-xs">Company Fit <select aria-label="Company Fit filter" className={sel} value={s.cf} onChange={(e) => set({ cf: e.target.value })}>{FIT_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="text-xs">Title Fit <select aria-label="Title Fit filter" className={sel} value={s.tf} onChange={(e) => set({ tf: e.target.value })}>{FIT_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="text-xs">Status <select aria-label="Status filter" className={sel} value={s.st} onChange={(e) => set({ st: e.target.value })}>
          <option value="">All</option>{Object.entries(LEAD_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></label>
        <Button className="ml-auto" variant="outline" size="sm" asChild><a href={`/api/campaigns/${id}/export`} download><Download className="size-4" /> Export CSV</a></Button>
      </div>
      {selected.size > 0 && <p className="mb-2 text-xs text-muted-foreground">{selected.size} selected · <button className="underline" onClick={() => setSelected(new Set())}>clear</button></p>}
      {error && <p className="mb-2 text-sm text-destructive">{error.message}</p>}
      <div className={`overflow-x-auto rounded-xl border bg-card shadow-card ${isFetching ? "opacity-70" : ""}`}>
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs font-medium text-muted-foreground">
            <tr>
              <th className="w-10 px-3 py-3"><Checkbox aria-label="Select page" checked={allSel} onCheckedChange={(v) => setSelected((p) => { const n = new Set(p); rows.forEach((r) => (v ? n.add(r.id) : n.delete(r.id))); return n; })} /></th>
              <th className="px-3 py-3">Email</th><th className="px-3 py-3">First Name</th><th className="px-3 py-3">Title</th><th className="px-3 py-3">Company</th>
              <th className="px-3 py-3">Company Fit</th><th className="px-3 py-3">Title Fit</th><th className="px-3 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-muted-foreground">{data ? "No leads match these filters." : "Loading…"}</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2.5"><Checkbox aria-label={`Select ${r.email}`} checked={selected.has(r.id)} onCheckedChange={(v) => setSelected((p) => { const n = new Set(p); if (v) n.add(r.id); else n.delete(r.id); return n; })} /></td>
                <td className="max-w-56 truncate px-3 py-2.5">{r.email || <span className="text-muted-foreground">(blank)</span>}</td>
                <td className="px-3 py-2.5">{r.firstName}</td>
                <td className="max-w-48 truncate px-3 py-2.5 text-muted-foreground" title={r.title}>{r.title}</td>
                <td className="max-w-44 truncate px-3 py-2.5">{r.company}</td>
                <td className="px-3 py-2.5"><FitBadge value={r.companyFit} reason={r.companyReason} /></td>
                <td className="px-3 py-2.5"><FitBadge value={r.titleFit} reason={r.titleReason} /></td>
                <td className="px-3 py-2.5"><LeadStatus status={r.status} reason={r.rejectionReason} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Hover a badge to see the AI's reason or why a lead was dropped. Export includes qualified leads only.</p>
      <div className="mt-4 flex items-center justify-between text-sm">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => navigate({ to: ".", search: (p) => ({ ...p, page: page - 1 }) })}><ChevronLeft className="size-4" /></Button>
          <span className="px-2 tabular-nums">Page {page} of {pages}</span>
          <Button variant="ghost" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => navigate({ to: ".", search: (p) => ({ ...p, page: page + 1 }) })}><ChevronRight className="size-4" /></Button>
        </div>
        <span className="tabular-nums text-muted-foreground">{data && data.total > 0 ? `${(page - 1) * 50 + 1}–${Math.min(page * 50, data.total)} of ${data.total.toLocaleString()}` : ""}</span>
      </div>
    </div>
  );
}
