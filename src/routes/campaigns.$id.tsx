import { createFileRoute, Link, Outlet, notFound } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef } from "react";
import { ArrowLeft } from "lucide-react";
import { campaignQuery } from "@/lib/queries";
import { runStep } from "@/lib/campaigns.functions";
import { StatusBadge } from "@/components/Badges";

export const Route = createFileRoute("/campaigns/$id")({
  loader: async ({ context, params }) => {
    const c = await context.queryClient.ensureQueryData(campaignQuery(params.id));
    if (!c) throw notFound();
    return { name: c.name };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData ? `${loaderData.name} — roister` : "Campaign — roister" },
      { name: "description", content: "Campaign qualification results." },
      { property: "og:title", content: loaderData ? `${loaderData.name} — roister` : "Campaign — roister" },
      { property: "og:description", content: "Campaign qualification results." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      ...(loaderData ? [] : [{ name: "robots", content: "noindex" }]),
    ],
  }),
  component: CampaignLayout,
  errorComponent: ({ error }) => <p className="text-destructive">{error instanceof Error ? error.message : "Could not load campaign."}</p>,
  notFoundComponent: () => <div><p className="mb-2 font-medium">Campaign not found.</p><Link to="/" className="text-primary underline">Back to campaigns</Link></div>,
});

/** Drives processing while this page is open: one bounded step per call, persisted on the server. */
function useProcessingDriver(id: string, active: boolean) {
  const step = useServerFn(runStep);
  const qc = useQueryClient();
  const running = useRef(false);
  useEffect(() => {
    if (!active || running.current) return;
    running.current = true;
    let cancelled = false;
    (async () => {
      while (!cancelled) {
        try {
          const r = await step({ data: { id } });
          qc.invalidateQueries({ queryKey: ["campaign", id] });
          qc.invalidateQueries({ queryKey: ["summary", id] });
          if (r.done) {
            qc.invalidateQueries({ queryKey: ["leads", id] });
            qc.invalidateQueries({ queryKey: ["campaigns"] });
            break;
          }
          const c = await qc.fetchQuery({ ...campaignQuery(id), staleTime: 0 });
          if (!c || c.paused || c.status !== "processing") break;
        } catch {
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
      running.current = false;
    })();
    return () => { cancelled = true; };
  }, [active, id, step, qc]);
}

function CampaignLayout() {
  const { id } = Route.useParams();
  const { data: c } = useSuspenseQuery(campaignQuery(id));
  useProcessingDriver(id, !!c && c.status === "processing" && !c.paused);
  if (!c) return null;
  const tab = "border-b-2 border-transparent px-1 pb-3 text-sm font-medium text-muted-foreground hover:text-foreground";
  const active = { className: "border-primary! text-primary!" };
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Link to="/" aria-label="Back to campaigns" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="size-5" /></Link>
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{c.name}</h1>
        <StatusBadge status={c.status} />
      </div>
      <nav className="mb-6 flex gap-6 border-b">
        <Link to="/campaigns/$id" params={{ id }} activeOptions={{ exact: true }} className={tab} activeProps={active}>Overview</Link>
        <Link to="/campaigns/$id/prompts" params={{ id }} className={tab} activeProps={active}>Prompts</Link>
        <Link to="/campaigns/$id/files" params={{ id }} className={tab} activeProps={active}>Files</Link>
        <Link to="/campaigns/$id/leads" params={{ id }} className={tab} activeProps={active}>Leads</Link>
      </nav>
      <Outlet />
    </div>
  );
}
