import { describe, expect, it } from "vitest";
import { attachmentDisposition, ATTACHMENT_BASE64_MAX, ATTACHMENT_CHUNK_BYTES } from "@/lib/attachments";

describe("campaign attachments", () => {
  it("uses an attachment disposition for downloads", () => {
    expect(attachmentDisposition("leads.csv", true)).toBe("attachment; filename=\"leads.csv\"; filename*=UTF-8''leads.csv");
  });

  it("opens originals inline without allowing header injection", () => {
    const value = attachmentDisposition("bad\"\r\nSet-Cookie: x.pdf", false);
    expect(value).toContain("inline;");
    expect(value).not.toContain("\r");
    expect(value).not.toContain("\n");
    expect(value).not.toContain("filename=\"bad\"");
  });

  it("bounds each CSV storage request to the encoded chunk size", () => {
    expect(ATTACHMENT_BASE64_MAX).toBe(Math.ceil(ATTACHMENT_CHUNK_BYTES / 3) * 4);
    expect(ATTACHMENT_BASE64_MAX).toBeLessThan(1024 * 1024);
  });
});
