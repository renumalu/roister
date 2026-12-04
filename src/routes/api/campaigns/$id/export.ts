import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const esc = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const Route = createFileRoute("/api/campaigns/$id/export")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const id = z.string().uuid().safeParse(params.id);
        if (!id.success) return new Response("Bad id", { status: 400 });
        const { getCsvColumns, qualifiedPage } = await import("@/lib/campaigns.server");
        const columns = await getCsvColumns(id.data);
        const extra = ["Clean First Name", "Clean Company Name", "Company Fit Reason", "Title Fit Reason"];
        const enc = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            controller.enqueue(enc.encode([...columns, ...extra].map(esc).join(",") + "\n"));
            let after = 0;
            for (;;) {
              const rows = await qualifiedPage(id.data, after, 1000);
              if (!rows.length) break;
              let chunk = "";
              for (const r of rows) {
                const raw = (r["raw"] as Record<string, string>) ?? {};
                chunk += [...columns.map((c) => raw[c]), r["clean_first_name"], r["clean_company_name"], r["company_reason"], r["title_reason"]].map(esc).join(",") + "\n";
                after = Number(r["id"]);
              }
              controller.enqueue(enc.encode(chunk));
            }
            controller.close();
          },
        });
        return new Response(stream, {
          headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="qualified-leads-${id.data.slice(0, 8)}.csv"`, "Cache-Control": "no-store" },
        });
      },
    },
  },
});
