import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { attachmentDisposition, ATTACHMENT_CHUNK_BYTES } from "@/lib/attachments";
import { neonUserError } from "@/lib/neon.server";

const paramsSchema = z.object({ id: z.string().uuid(), kind: z.enum(["csv", "icp"]) });

export const Route = createFileRoute("/api/campaigns/$id/files/$kind")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const parsed = paramsSchema.safeParse(params);
        if (!parsed.success) return new Response("Invalid campaign file", { status: 400 });
        const { id, kind } = parsed.data;
        const download = new URL(request.url).searchParams.get("download") === "1";
        try {
          const { getAttachment, readAttachmentChunk } = await import("@/lib/campaigns.server");
          const file = await getAttachment(id, kind);
          if (!file) return new Response("This original file was not retained. Upload it again to make it available here.", { status: 404 });
          if (file.storedBytes !== file.sizeBytes) return new Response("This file did not finish uploading. Upload it again before opening it.", { status: 409 });

          const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
              try {
                for (let offset = 1; offset <= file.storedBytes; offset += ATTACHMENT_CHUNK_BYTES) {
                  const base64 = await readAttachmentChunk(id, kind, offset, ATTACHMENT_CHUNK_BYTES);
                  if (!base64) break;
                  const bytes = Buffer.from(base64, "base64");
                  if (!bytes.length) break;
                  controller.enqueue(bytes);
                }
                controller.close();
              } catch (error) {
                console.error("Attachment streaming failed", error);
                controller.error(error);
              }
            },
          });
          return new Response(stream, {
            headers: {
              "Content-Type": kind === "icp" ? "application/pdf" : "text/csv; charset=utf-8",
              "Content-Disposition": attachmentDisposition(file.filename, download),
              "Content-Length": String(file.sizeBytes),
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (error) {
          console.error("Attachment read failed", error);
          const { status, message } = neonUserError(error);
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
