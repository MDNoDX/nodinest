import { describe, expect, it, vi } from "vitest";
import { flattenLinks, sanitizeDoc } from "@/lib/writeup-doc";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {}, withUser: vi.fn() }));
const { embedOf } = await import("@/server/link-media");

describe("links that become media in a write-up", () => {
  it("knows Instagram posts / reels and TikTok videos", () => {
    expect(embedOf("https://www.instagram.com/p/C9abcDEF123/?igsh=x")).toEqual({
      provider: "instagram",
      src: "https://www.instagram.com/p/C9abcDEF123/embed",
    });
    expect(embedOf("https://instagram.com/reels/DAbc_12345/")?.src).toBe(
      "https://www.instagram.com/reel/DAbc_12345/embed",
    );
    expect(embedOf("https://www.tiktok.com/@someone/video/7312345678901234567?lang=en")).toEqual({
      provider: "tiktok",
      src: "https://www.tiktok.com/embed/v2/7312345678901234567",
    });
    expect(embedOf("https://example.com/p/abc")).toBeNull();
  });

  it("keeps cards and allowed frames only, and exports them as links", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        { type: "linkCard", attrs: { url: "https://asaxiy.uz/x", title: "Kitob", site: "Asaxiy" } },
        {
          type: "embed",
          attrs: {
            provider: "tiktok",
            src: "https://www.tiktok.com/embed/v2/7312345678901234567",
            url: "https://www.tiktok.com/@a/video/7312345678901234567",
          },
        },
        {
          type: "embed",
          attrs: {
            provider: "instagram",
            src: "https://evil.test/frame",
            url: "https://evil.test",
          },
        },
        { type: "linkCard", attrs: { url: "javascript:alert(1)" } },
      ],
    });
    expect(doc.content.map((n) => n.type)).toEqual(["linkCard", "embed"]);
    const flat = flattenLinks(doc);
    expect(flat.content[0]).toMatchObject({
      type: "paragraph",
      content: [{ text: "Kitob — https://asaxiy.uz/x", marks: [{ type: "link" }] }],
    });
  });
});
