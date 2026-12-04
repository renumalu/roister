import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { FileText, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { appendCsvAttachment, appendCsvChunk, createCampaign, startCsv, uploadIcp } from "@/lib/campaigns.functions";
import { autoMapColumns, MAPPABLE_FIELDS, type ColumnMapping } from "@/lib/rules";
import { chunkToImport } from "@/lib/csv";
import { ATTACHMENT_CHUNK_BYTES, blobToBase64 } from "@/lib/attachments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";

export const Route = createFileRoute("/campaigns/new")({
  head: () => ({
    meta: [
      { title: "Create Campaign — roister" },
      { name: "description", content: "Upload a leads CSV and ICP PDF to start a qualification campaign." },
      { property: "og:title", content: "Create Campaign — roister" },
      { property: "og:description", content: "Upload a leads CSV and ICP PDF." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CreateCampaign,
});

const CHUNK = 250;
const REQUIRED: (typeof MAPPABLE_FIELDS)[number][] = ["email", "company_name", "title"];

function DropZone({ label, hint, accept, file, onFile, testId }: { label: string; hint: string; accept: string; file: File | null; onFile: (f: File | null) => void; testId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div>
      <Label className="mb-2 block">{label}</Label>
      {file ? (
        <div className="flex items-center gap-3 rounded-xl border bg-surface px-4 py-3">
          <FileText className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{file.name}</p><p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p></div>
          <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()}>Replace</Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove file" onClick={() => onFile(null)}><X className="size-4" /></Button>
        </div>
      ) : (
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
          className={`flex flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center text-sm ${over ? "border-primary bg-accent" : "border-input"}`}>
          <Upload className="mb-1 size-5 text-muted-foreground" />
          <p>Drag and drop here, or <button type="button" className="font-medium text-primary underline" onClick={() => ref.current?.click()}>choose file</button></p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      )}
      <input ref={ref} data-testid={testId} type="file" accept={accept} className="hidden" onChange={(e) => { onFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
    </div>
  );
}

function CreateCampaign() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const create = useServerFn(createCampaign);
  const start = useServerFn(startCsv);
  const append = useServerFn(appendCsvChunk);
  const saveCsvAttachment = useServerFn(appendCsvAttachment);
  const icp = useServerFn(uploadIcp);
  const [name, setName] = useState("");
  const [csv, setCsv] = useState<File | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const pickCsv = (f: File | null) => {
    setError(null);
    if (f && !/\.csv$/i.test(f.name)) { setError("Leads file must be a .csv"); return; }
    if (f && f.size > 100 * 1024 * 1024) { setError("CSV must be under 100 MB"); return; }
    setCsv(f); setHeaders([]); setMapping({});
    if (!f) return;
    Papa.parse<Record<string, string>>(f, { header: true, preview: 1, complete: (r) => {
      const h = (r.meta.fields ?? []).map((x) => x.replace(/^\uFEFF/, ""));
      setHeaders(h); setMapping(autoMapColumns(h));
    } });
  };
  const pickPdf = (f: File | null) => {
    setError(null);
    if (f && !/\.pdf$/i.test(f.name)) { setError("ICP file must be a .pdf"); return; }
    if (f && f.size > 10 * 1024 * 1024) { setError("PDF must be under 10 MB"); return; }
    setPdf(f);
  };

  const missing = REQUIRED.filter((f) => !mapping[f]);
  const canSubmit = name.trim() && csv && pdf && headers.length && missing.length === 0 && !busy;

  async function uploadCsv(id: string, file: File) {
    await start({ data: { id, filename: file.name, sizeBytes: file.size, columns: headers, mapping } });
    setBusy("Saving original CSV…");
    for (let offset = 0; offset < file.size; offset += ATTACHMENT_CHUNK_BYTES) {
      const end = Math.min(file.size, offset + ATTACHMENT_CHUNK_BYTES);
      const base64 = await blobToBase64(file.slice(offset, end));
      await saveCsvAttachment({ data: { id, base64 } });
      setPct(Math.round((end / file.size) * 100));
    }
    setBusy("Importing leads…");
    setPct(0);
    let rowNo = 1;
    await new Promise<void>((resolve, reject) => {
      Papa.parse<Record<string, string>>(file, {
        header: true, skipEmptyLines: "greedy", chunkSize: 512 * 1024,
        transformHeader: (h) => h.replace(/^\uFEFF/, ""),
        chunk: (res, parser) => {
          parser.pause();
          const { rows, errors } = chunkToImport(res, rowNo);
          (async () => {
            for (let i = 0; i < rows.length; i += CHUNK) {
              await append({ data: { id, startRow: rowNo + i, rows: rows.slice(i, i + CHUNK), mapping, errors: i === 0 ? errors : [] } });
            }
            rowNo += rows.length;
            setPct(Math.min(99, Math.round(((res.meta.cursor ?? 0) / file.size) * 100)));
            parser.resume();
          })().catch((e) => { parser.abort(); reject(e); });
        },
        complete: () => resolve(),
        error: (e) => reject(e),
      });
    });
    return rowNo - 1;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !csv || !pdf) return;
    setError(null);
    let id: string | null = null;
    try {
      setBusy("Creating campaign…");
      id = await create({ data: { name: name.trim() } });
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      setBusy("Uploading leads…"); setPct(0);
      const n = await uploadCsv(id, csv);
      setPct(100);
      setBusy("Reading ICP and generating prompts…");
      const fd = new FormData(); fd.append("id", id); fd.append("file", pdf);
      await icp({ data: fd });
      toast.success(`Imported ${n.toLocaleString()} rows`);
      navigate({ to: "/campaigns/$id", params: { id } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed";
      setError(msg); toast.error(msg);
      if (id) toast.message("The campaign was saved as a draft. You can retry from its Files tab.");
    } finally { setBusy(null); }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Create Campaign</h1>
      <div className="space-y-6 rounded-xl border bg-card p-6 shadow-card">
        <div>
          <Label htmlFor="name" className="mb-2 block">Campaign Name</Label>
          <Input id="name" maxLength={200} placeholder="e.g. Honeybadger – Tech Companies" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <DropZone testId="csv-input" label="Upload Leads CSV" hint="CSV (up to ~30,000 rows, 100 MB)" accept=".csv,text/csv" file={csv} onFile={pickCsv} />
        {headers.length > 0 && (
          <div className="rounded-xl border bg-surface p-4">
            <p className="mb-1 text-sm font-medium">Column mapping</p>
            <p className="mb-3 text-xs text-muted-foreground">{headers.length} columns detected. All original columns are kept; correct any mapping below.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {MAPPABLE_FIELDS.map((f) => (
                <label key={f} className="flex items-center justify-between gap-2 text-xs">
                  <span className="capitalize">{f.replace(/_/g, " ")}{REQUIRED.includes(f) && " *"}</span>
                  <select aria-label={`Column for ${f}`} className="w-40 rounded-md border bg-background px-2 py-1 text-xs" value={mapping[f] ?? ""}
                    onChange={(e) => setMapping((m) => { const n = { ...m }; if (e.target.value) n[f] = e.target.value; else delete n[f]; return n; })}>
                    <option value="">— none —</option>
                    {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {missing.length > 0 && <p className="mt-2 text-xs text-destructive">Map required fields: {missing.join(", ")}</p>}
          </div>
        )}
        <DropZone testId="pdf-input" label="Upload ICP (PDF)" hint="PDF (ICP / Targeting Definition), up to 10 MB" accept=".pdf,application/pdf" file={pdf} onFile={pickPdf} />
        {busy && (
          <div className="space-y-2"><p className="text-sm text-muted-foreground">{busy}</p>{busy.startsWith("Uploading") && <Progress value={pct} />}</div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" asChild><Link to="/">Cancel</Link></Button>
          <Button type="submit" disabled={!canSubmit}>Create Campaign</Button>
        </div>
      </div>
    </form>
  );
}
