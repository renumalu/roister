import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Download, Pause, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { campaignQuery, summaryQuery } from "@/lib/queries";
import { setPaused, startProcessing } from "@/lib/campaigns.functions";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/campaigns/$id/")({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(summaryQuery(params.id)),
  component: Overview,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Error"}</p>,
  notFoundComponent: () => <p>Not found</p>,
});

const STEPS = [
  { key: "import", label: "Import" }, { key: "clean", label: "Clean" }, { key: "company_fit", label: "Company Fit" },
  { key: "title_fit", label: "Title Fit" }, { key: "finalize", label: "Finalize" },
];

function Stat({ label, value, highlight }: { label: string; value: number | string; highlight?: boolean }) {
  return (
    <div className={cn("rounded-xl border bg-card p-4 shadow-card", highlight && "border-success/40 bg-success-soft")}>
      <p className={cn("text-xs text-muted-foreground", highlight && "text-success")}>{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{typeof value === "number" ? value.toLocaleString() : value}</p>
    </div>
  );
}

function Overview() {
  const { id } = Route.useParams();
  const { data: c } = useSuspenseQuery(campaignQuery(id));
  const live = c?.status === "processing";
  const { data: s } = useSuspenseQuery(summaryQuery(id, live));
  const qc = useQueryClient();
  const start = useServerFn(startProcessing);
  const pause = useServerFn(setPaused);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["campaign", id] }); qc.invalidateQueries({ queryKey: ["summary", id] }); qc.invalidateQueries({ queryKey: ["campaigns"] }); };
  const startM = useMutation({ mutationFn: () => start({ data: { id } }), onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const pauseM = useMutation({ mutationFn: (p: boolean) => pause({ data: { id, paused: p } }), onSuccess: refresh, onError: (e) => toast.error(e.message) });
  if (!c) return null;

  const hasCsv = c.files.some((f) => f.kind === "csv");
  const hasIcp = c.files.some((f) => f.kind === "icp");
  const stageIdx = c.status === "completed" ? STEPS.length : Math.max(1, STEPS.findIndex((x) => x.key === c.stage));
  const job = c.job;
  const pct = c.status === "completed" ? 100 : job && job.total ? Math.round((job.processed / job.total) * 100) : 0;
  const overall = c.status === "completed" ? 100 : Math.round(((stageIdx + pct / 100) / STEPS.length) * 100);

  const showProgress = c.status === "processing" || c.status === "completed";

  return (
    <div className="space-y-6">
      {c.status !== "processing" && c.status !== "completed" && (
        <div className="rounded-xl border bg-card p-6 shadow-card">
          <h2 className="text-lg font-semibold">Ready to qualify</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {!hasCsv ? "Upload a leads CSV in the Files tab." : !hasIcp ? "Upload an ICP PDF in the Files tab." : "Review the generated prompts, then start processing. The latest saved prompts are used."}
          </p>
          <div className="mt-4 flex gap-2">
            <Button disabled={!hasCsv || !hasIcp || startM.isPending} onClick={() => startM.mutate()}><Play className="size-4" /> Start processing</Button>
            <Button variant="outline" asChild><Link to="/campaigns/$id/prompts" params={{ id }}>Review prompts</Link></Button>
          </div>
        </div>
      )}

      {showProgress && (
        <div className="rounded-xl border bg-card p-6 shadow-card">
          <ol className="mb-6 flex items-start justify-between">
            {STEPS.map((st, i) => {
              const done = i < stageIdx; const cur = i === stageIdx && c.status === "processing";
              return (
                <li key={st.key} className="flex flex-1 flex-col items-center gap-2 text-xs font-medium">
                  <span className={cn("flex size-7 items-center justify-center rounded-full border-2", done ? "border-primary bg-primary text-primary-foreground" : cur ? "border-primary bg-background" : "border-input bg-background")}>
                    {done && <Check className="size-4" />}
                  </span>
                  <span className={cn(done || cur ? "text-foreground" : "text-muted-foreground")}>{st.label}</span>
                </li>
              );
            })}
          </ol>
          <div className="rounded-lg border bg-surface p-4">
            <div className="mb-2 flex justify-between text-sm font-medium">
              <span>{c.status === "completed" ? "Processing complete" : c.paused ? "Paused" : `Processing ${STEPS[stageIdx]?.label ?? ""}…`}</span>
              <span className="tabular-nums">{overall}%</span>
            </div>
            <Progress value={overall} />
            {c.status === "processing" && job && job.total > 0 && (
              <p className="mt-2 text-xs text-muted-foreground tabular-nums">{job.processed.toLocaleString()} of {job.total.toLocaleString()} done in this stage · {(job.total - job.processed).toLocaleString()} remaining</p>
            )}
          </div>
          {c.error && <p className="mt-3 text-sm text-destructive">{c.error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {c.status === "processing" && (c.paused
              ? <Button onClick={() => pauseM.mutate(false)}><Play className="size-4" /> Resume</Button>
              : <Button variant="outline" onClick={() => pauseM.mutate(true)}><Pause className="size-4" /> Pause</Button>)}
            {c.status === "completed" && (
              <>
                <Button asChild><a href={`/api/campaigns/${id}/export`} download><Download className="size-4" /> Export qualified CSV</a></Button>
                <Button variant="outline" disabled={startM.isPending} onClick={() => startM.mutate()}><RotateCcw className="size-4" /> Re-run with latest prompts</Button>
              </>
            )}
          </div>
          {c.status === "processing" && <p className="mt-3 text-xs text-muted-foreground">Keep this page open while processing. Progress is saved after every batch, so you can come back and it will continue.</p>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Total Imported" value={s.totalImported} />
        <Stat label="After Cleaning" value={s.afterCleaning} />
        <Stat label="Company Fit" value={s.companyFit} />
        <Stat label="Title Fit" value={s.titleFit} />
        <Stat label="Dropped – Personal Email" value={s.droppedPersonal} />
        <Stat label="Dropped – Domain Mismatch" value={s.droppedDomain} />
        <Stat label="Companies Scored" value={`${s.companiesScored.toLocaleString()} / ${s.companiesTotal.toLocaleString()}`} />
        <Stat label="Final Qualified Leads" value={s.qualified} highlight />
      </div>

      <div className="rounded-xl border bg-card p-6 shadow-card">
        <h2 className="mb-3 font-semibold">Processing Breakdown</h2>
        <dl className="divide-y text-sm">
          {[
            ["Blank emails (dropped)", s.blank], ["Malformed emails (dropped)", s.malformed], ["Duplicate emails (dropped)", s.duplicate],
            ["Company no fit (incl. insufficient data)", s.companyNoFit], ["Title no fit (incl. insufficient data)", s.titleNoFit],
            ["Personal email (dropped)", s.droppedPersonal], ["Domain mismatch (dropped)", s.droppedDomain], ["Final qualified", s.qualified],
          ].map(([k, v]) => (
            <div key={String(k)} className="flex justify-between py-2"><dt>{k}</dt><dd className="tabular-nums font-medium">{Number(v).toLocaleString()}</dd></div>
          ))}
        </dl>
        {c.job && c.job.errors.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-medium text-destructive">{c.job.errors.length} processing / row parsing errors</summary>
            <ul className="mt-2 max-h-60 space-y-1 overflow-auto text-xs text-muted-foreground">
              {c.job.errors.map((e, i) => <li key={i}>{e.row ? `Row ${e.row}: ` : ""}{e.message}</li>)}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
