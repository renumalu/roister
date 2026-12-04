import { queryOptions } from "@tanstack/react-query";
import { getCampaign, getIcp, getPrompts, getSettings, getSummary, listCampaigns, listLeads } from "./campaigns.functions";

export const campaignsQuery = (search: string, status: string) =>
  queryOptions({ queryKey: ["campaigns", search, status], queryFn: () => listCampaigns({ data: { search, status } }) });

export const campaignQuery = (id: string) =>
  queryOptions({
    queryKey: ["campaign", id],
    queryFn: () => getCampaign({ data: { id } }),
    refetchInterval: (q) => (q.state.data?.status === "processing" ? 2000 : false),
  });

export const summaryQuery = (id: string, live = false) =>
  queryOptions({ queryKey: ["summary", id], queryFn: () => getSummary({ data: { id } }), refetchInterval: live ? 2500 : false });

export const promptsQuery = (id: string) => queryOptions({ queryKey: ["prompts", id], queryFn: () => getPrompts({ data: { id } }) });
export const icpQuery = (id: string) => queryOptions({ queryKey: ["icp", id], queryFn: () => getIcp({ data: { id } }) });
export const settingsQuery = () => queryOptions({ queryKey: ["settings"], queryFn: () => getSettings() });

export type LeadsParams = { page: number; search: string; companyFit: string; titleFit: string; status: string };
export const leadsQuery = (id: string, p: LeadsParams) =>
  queryOptions({ queryKey: ["leads", id, p], queryFn: () => listLeads({ data: { id, pageSize: 50, ...p } }) });
