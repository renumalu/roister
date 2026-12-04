import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Copy, Pencil } from "lucide-react";
import { toast } from "sonner";
import { icpQuery, promptsQuery } from "@/lib/queries";
import { savePrompt } from "@/lib/campaigns.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/campaigns/$id/prompts")({
  loader: ({ context, params }) => Promise.all([context.queryClient.ensureQueryData(promptsQuery(params.id)), context.queryClient.ensureQueryData(icpQuery(params.id))]),
  component: Prompts,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Error"}</p>,
  notFoundComponent: () => <p>Not found</p>,
});

function PromptCard({ id, kind, title, prompt }: { id: string; kind: "company" | "title"; title: string; prompt: { version: number; content: string } | null }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(prompt?.content ?? "");
  const qc = useQueryClient();
  const save = useServerFn(savePrompt);
  const m = useMutation({
    mutationFn: () => save({ data: { id, kind, content: text } }),
    onSuccess: () => { toast.success(`${title} saved`); setEditing(false); qc.invalidateQueries({ queryKey: ["prompts", id] }); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section className="rounded-xl border bg-card p-5 shadow-card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title} {prompt && <span className="ml-1 text-xs font-normal text-muted-foreground">v{prompt.version}</span>}</h2>
        <div className="flex gap-1">
          <Button variant="ghost" size="icon" aria-label={`Copy ${title}`} disabled={!prompt} onClick={() => { navigator.clipboard.writeText(prompt?.content ?? ""); toast.success("Copied"); }}><Copy className="size-4" /></Button>
          {!editing && <Button variant="ghost" size="icon" aria-label={`Edit ${title}`} disabled={!prompt} onClick={() => { setText(prompt?.content ?? ""); setEditing(true); }}><Pencil className="size-4" /></Button>}
        </div>
      </div>
      {!prompt ? <p className="text-sm text-muted-foreground">Not generated yet — upload an ICP PDF in the Files tab.</p> : editing ? (
        <div className="space-y-2">
          <Textarea aria-label={`${title} text`} value={text} onChange={(e) => setText(e.target.value)} rows={16} className="font-mono text-xs" />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button disabled={m.isPending || text.trim().length < 20} onClick={() => m.mutate()}>Save</Button>
          </div>
        </div>
      ) : <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-4 font-sans text-sm leading-relaxed">{prompt.content}</pre>}
    </section>
  );
}

function Prompts() {
  const { id } = Route.useParams();
  const { data } = useSuspenseQuery(promptsQuery(id));
  const { data: icp } = useSuspenseQuery(icpQuery(id));
  const profile = icp?.profile;
  return (
    <div className="space-y-5">
      {profile && (
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 font-semibold">Extracted ICP{profile["segment"] ? ` — ${String(profile["segment"])}` : ""}</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {Object.entries(profile).filter(([k, v]) => k !== "segment" && (Array.isArray(v) ? v.length : v)).map(([k, v]) => (
              <div key={k}><dt className="text-xs font-medium capitalize text-muted-foreground">{k.replace(/_/g, " ")}</dt><dd>{Array.isArray(v) ? v.join(", ") : v}</dd></div>
            ))}
          </dl>
        </section>
      )}
      <PromptCard key={`c${data.company?.version}`} id={id} kind="company" title="Company-Fit Prompt" prompt={data.company} />
      <PromptCard key={`t${data.title?.version}`} id={id} kind="title" title="Title-Fit Prompt" prompt={data.title} />
    </div>
  );
}
