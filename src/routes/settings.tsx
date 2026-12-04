import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { settingsQuery } from "@/lib/queries";
import { saveSettings } from "@/lib/campaigns.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/settings")({
  loader: ({ context }) => context.queryClient.ensureQueryData(settingsQuery()),
  head: () => ({
    meta: [
      { title: "Settings — roister" }, { name: "description", content: "Processing settings." },
      { property: "og:title", content: "Settings — roister" }, { property: "og:description", content: "Processing settings." },
      { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Error"}</p>,
  notFoundComponent: () => <p>Not found</p>,
});

function SettingsPage() {
  const { data } = useSuspenseQuery(settingsQuery());
  const [batch, setBatch] = useState(String(data.batchSize));
  const [conc, setConc] = useState(String(data.concurrency));
  const save = useServerFn(saveSettings);
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => save({ data: { batchSize: Number(batch), concurrency: Number(conc) } }),
    onSuccess: () => { toast.success("Settings saved"); qc.invalidateQueries({ queryKey: ["settings"] }); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="max-w-xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="space-y-5 rounded-xl border bg-card p-6 shadow-card">
        <div>
          <Label htmlFor="batch" className="mb-2 block">Companies per batch (1–50)</Label>
          <Input id="batch" type="number" min={1} max={50} value={batch} onChange={(e) => setBatch(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">How many companies are scored before results are saved. Titles are scored 20 per AI request.</p>
        </div>
        <div>
          <Label htmlFor="conc" className="mb-2 block">Parallel AI requests (1–10)</Label>
          <Input id="conc" type="number" min={1} max={10} value={conc} onChange={(e) => setConc(e.target.value)} />
        </div>
        <Button disabled={m.isPending} onClick={() => m.mutate()}>Save</Button>
      </div>
    </div>
  );
}
