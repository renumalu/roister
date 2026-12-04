import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import * as svc from "./campaigns.server";
import { safe } from "./neon.server";
import { MAPPABLE_FIELDS } from "./rules";
import { ATTACHMENT_BASE64_MAX } from "./attachments";

const idSchema = z.object({ id: z.string().uuid() });
const mappingSchema = z.object(Object.fromEntries(MAPPABLE_FIELDS.map((f) => [f, z.string().max(300).optional()]))).partial();

export const listCampaigns = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ search: z.string().max(200).default(""), status: z.string().max(20).default("") }).parse(d ?? {}))
  .handler(({ data }) => safe(() => svc.listCampaigns(data.search, data.status)));

export const createCampaign = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ name: z.string().trim().min(1).max(200) }).parse(d))
  .handler(({ data }) => safe(() => svc.createCampaign(data.name)));

export const deleteCampaign = createServerFn({ method: "POST" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.deleteCampaign(data.id)));

export const getCampaign = createServerFn({ method: "GET" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.getCampaign(data.id)));

export const startCsv = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().uuid(), filename: z.string().max(300), sizeBytes: z.number().int().min(1).max(100 * 1024 * 1024), columns: z.array(z.string().max(300)).max(500), mapping: mappingSchema }).parse(d))
  .handler(({ data }) => safe(() => svc.startCsv(data.id, data.filename, data.sizeBytes, data.columns, data.mapping)));

export const appendCsvAttachment = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({
    id: z.string().uuid(),
    base64: z.string().min(4).max(ATTACHMENT_BASE64_MAX)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/, "Invalid file chunk")
      .refine((value) => value.length % 4 === 0, "Invalid file chunk"),
  }).parse(d))
  .handler(({ data }) => safe(() => svc.appendCsvAttachment(data.id, data.base64)));

export const appendCsvChunk = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({
    id: z.string().uuid(), startRow: z.number().int().min(1),
    rows: z.array(z.record(z.string(), z.string().max(20000))).max(500),
    mapping: mappingSchema,
    errors: z.array(z.object({ row: z.number().int(), message: z.string().max(500) })).max(500).default([]),
  }).parse(d))
  .handler(({ data }) => safe(() => svc.appendCsvChunk(data.id, data.startRow, data.rows, data.mapping, data.errors)));

export const uploadIcp = createServerFn({ method: "POST" })
  .inputValidator((d) => {
    if (!(d instanceof FormData)) throw new Error("Expected form data");
    const file = d.get("file");
    const id = d.get("id");
    if (!(file instanceof File)) throw new Error("No file");
    if (file.size > 10 * 1024 * 1024) throw new Error("ICP PDF must be under 10 MB");
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") throw new Error("ICP must be a PDF");
    return { id: z.string().uuid().parse(id), file };
  })
  .handler(async ({ data }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error("This file is not a valid PDF");
    await safe(() => svc.processIcp(data.id, data.file.name, data.file.size, bytes, Buffer.from(bytes).toString("base64")));
    await safe(() => svc.markUploaded(data.id));
    return { ok: true };
  });

export const markUploaded = createServerFn({ method: "POST" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.markUploaded(data.id)));

export const getIcp = createServerFn({ method: "GET" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.getIcp(data.id)));

export const getPrompts = createServerFn({ method: "GET" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.getPrompts(data.id)));

export const savePrompt = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().uuid(), kind: z.enum(["company", "title"]), content: z.string().trim().min(20).max(20000) }).parse(d))
  .handler(({ data }) => safe(() => svc.savePrompt(data.id, data.kind, data.content)));

export const startProcessing = createServerFn({ method: "POST" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.startProcessing(data.id)));

export const runStep = createServerFn({ method: "POST" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.runStep(data.id)));

export const setPaused = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().uuid(), paused: z.boolean() }).parse(d))
  .handler(({ data }) => safe(() => svc.setPaused(data.id, data.paused)));

export const getSummary = createServerFn({ method: "GET" })
  .inputValidator((d) => idSchema.parse(d))
  .handler(({ data }) => safe(() => svc.getSummary(data.id)));

export const listLeads = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({
    id: z.string().uuid(), page: z.number().int().min(1).default(1), pageSize: z.number().int().min(10).max(200).default(50),
    search: z.string().max(200).default(""), companyFit: z.string().max(30).default(""), titleFit: z.string().max(30).default(""), status: z.string().max(40).default(""),
  }).parse(d))
  .handler(({ data }) => safe(() => svc.listLeads(data.id, data)));

export const getSettings = createServerFn({ method: "GET" }).handler(() => safe(() => svc.getSettings()));

export const saveSettings = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ batchSize: z.number().int().min(1).max(50), concurrency: z.number().int().min(1).max(10) }).parse(d))
  .handler(({ data }) => safe(() => svc.saveSettings(data.batchSize, data.concurrency)));
