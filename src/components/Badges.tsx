import { cn } from "@/lib/utils";

const STATUS: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  uploaded: "bg-warning-soft text-warning",
  processing: "bg-info-soft text-primary",
  completed: "bg-success-soft text-success",
  failed: "bg-danger-soft text-destructive",
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", STATUS[status] ?? STATUS["draft"])}>{status}</span>;
}

const FIT: Record<string, [string, string]> = {
  fit: ["Fit", "bg-success-soft text-success"],
  no_fit: ["No Fit", "bg-danger-soft text-destructive"],
  insufficient_data: ["Unclear", "bg-warning-soft text-warning"],
};

export function FitBadge({ value, reason }: { value: string | null; reason?: string | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const [label, cls] = FIT[value] ?? [value, "bg-muted text-muted-foreground"];
  return <span title={reason ?? undefined} className={cn("inline-flex cursor-default rounded-full px-2.5 py-0.5 text-xs font-medium", cls)}>{label}</span>;
}

export const LEAD_STATUS_LABEL: Record<string, string> = {
  imported: "Imported", clean: "Clean", dropped_blank: "Blank email", dropped_malformed: "Malformed email",
  dropped_duplicate: "Duplicate", company_fit: "Company fit", company_no_fit: "Company no fit",
  title_fit: "Title fit", title_no_fit: "Title no fit", dropped_personal_email: "Personal email",
  dropped_domain_mismatch: "Domain mismatch", qualified: "Qualified",
};

export function LeadStatus({ status, reason }: { status: string; reason?: string | null }) {
  const cls = status === "qualified" ? "bg-success-soft text-success" : status.startsWith("dropped") || status.endsWith("no_fit") ? "bg-danger-soft text-destructive" : "bg-muted text-muted-foreground";
  return <span title={reason ?? undefined} className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", cls)}>{LEAD_STATUS_LABEL[status] ?? status}</span>;
}
