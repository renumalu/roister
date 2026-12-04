import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { Download, ExternalLink, FileText } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { campaignQuery, icpQuery } from "@/lib/queries";
import { uploadIcp } from "@/lib/campaigns.functions";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/campaigns/$id/files")({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(icpQuery(params.id)),
  component: Files,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Error"}</p>,
  notFoundComponent: () => <p>Not found</p>,
});

function Files() {
  const { id } = Route.useParams();
  const { data: c } = useSuspenseQuery(campaignQuery(id));
  const { data: icp } = useSuspenseQuery(icpQuery(id));
  const upload = useServerFn(uploadIcp);
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!c) return null;
  const locked = c.status === "processing";

  async function replaceIcp(f: File) {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("id", id); fd.append("file", f);
      await upload({ data: fd });
      toast.success("ICP read and new prompt versions generated");
      ["campaign", "icp", "prompts"].forEach((k) => qc.invalidateQueries({ queryKey: [k, id] }));
    } catch (e) { toast.error(e instanceof Error ? e.message : "Upload failed"); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-2">
        {(["csv", "icp"] as const).map((kind) => {
          const f = c.files.find((x) => x.kind === kind);
          const hasOriginal = !!f && f.storedBytes === f.sizeBytes;
          const originalUrl = `/api/campaigns/${id}/files/${kind}`;
          return (
            <div key={kind} className="rounded-xl border bg-card p-5 shadow-card">
              <p className="mb-2 text-xs font-medium uppercase text-muted-foreground">{kind === "csv" ? "Leads CSV" : "ICP PDF"}</p>
              {f ? (
                <div className="flex items-start gap-3">
                  <FileText className="mt-0.5 size-5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{f.filename}</p>
                    <p className="text-xs text-muted-foreground">{(f.sizeBytes / 1024).toFixed(1)} KB · {format(new Date(f.createdAt), "MMM d, yyyy HH:mm")}{f.rowCount != null && ` · ${f.rowCount.toLocaleString()} rows`}{f.columns && Array.isArray((f.columns as unknown as { columns?: string[] }).columns) && ` · ${(f.columns as unknown as { columns: string[] }).columns.length} columns`}</p>
                  </div>
                </div>
              ) : <p className="text-sm text-muted-foreground">Not uploaded.</p>}
              {f && hasOriginal && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" asChild><a href={originalUrl} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Open</a></Button>
                  <Button variant="outline" size="sm" asChild><a href={`${originalUrl}?download=1`} download={f.filename}><Download className="size-4" /> Download</a></Button>
                </div>
              )}
              {f && !hasOriginal && <p className="mt-3 text-xs text-muted-foreground">The original file content was not retained for this older upload.</p>}
              {kind === "icp" && (
                <>
                  <Button className="mt-3" variant="outline" size="sm" disabled={busy || locked} onClick={() => ref.current?.click()}>{busy ? "Reading ICP…" : f ? "Replace ICP" : "Upload ICP"}</Button>
                  <input ref={ref} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(e) => { const x = e.target.files?.[0]; if (x) replaceIcp(x); e.target.value = ""; }} />
                </>
              )}
            </div>
          );
        })}
      </div>
      {icp && (
        <details className="rounded-xl border bg-card p-5 shadow-card">
          <summary className="cursor-pointer font-semibold">Extracted ICP text</summary>
          <pre className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{icp.rawText}</pre>
        </details>
      )}
    </div>
  );
}
