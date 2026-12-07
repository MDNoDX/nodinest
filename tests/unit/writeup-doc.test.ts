import { describe, expect, it } from "vitest";
import {
  countWords,
  docOutline,
  docToPlain,
  markdownToNodes,
  sanitizeDoc,
} from "@/lib/writeup-doc";

describe("taqriz documents", () => {
  it("keeps only allowed nodes, marks and safe links", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1, onclick: "x" },
          content: [{ type: "text", text: "Bob" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "a", marks: [{ type: "bold" }, { type: "evil" }] },
            {
              type: "text",
              text: "b",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
            {
              type: "text",
              text: "c",
              marks: [{ type: "link", attrs: { href: "https://e.org/x" } }],
            },
            { type: "image", attrs: { src: "https://e.org/p.png" } },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "rm -rf" }] },
        { type: "iframe" },
      ],
    });
    expect(doc.content).toHaveLength(2);
    expect(doc.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Bob" }],
    });
    const p = doc.content[1].content!;
    expect(p[0].marks).toEqual([{ type: "bold" }]);
    expect(p[1].marks).toBeUndefined();
    expect(p[2].marks).toEqual([{ type: "link", attrs: { href: "https://e.org/x" } }]);
    expect(p).toHaveLength(3);
  });

  it("never returns an empty document and survives garbage", () => {
    for (const raw of [null, 42, "x", {}, { content: "nope" }, { content: [null, 1, "a"] }])
      expect(sanitizeDoc(raw)).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("plain text, word count and chapters (optional)", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Kirish so‘zi." }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Til ofatlari" }] },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "g‘iybat" }] }],
            },
          ],
        },
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Yolg‘on" }] },
      ],
    });
    expect(docToPlain(doc, { markHeadings: true })).toBe(
      "Kirish so‘zi.\n## Til ofatlari\n• g‘iybat\n### Yolg‘on",
    );
    expect(countWords(docToPlain(doc))).toBe(6);
    expect(docOutline(doc).map((o) => [o.level, o.text])).toEqual([
      [2, "Til ofatlari"],
      [3, "Yolg‘on"],
    ]);
  });

  it("light Markdown for the AI", () => {
    const nodes = markdownToNodes(
      "## Bob 1\nMatn **muhim** va *kursiv*.\n\n- bir\n- ikki\n> iqtibos",
    );
    expect(nodes.map((n) => n.type)).toEqual(["heading", "paragraph", "bulletList", "blockquote"]);
    expect(nodes[1].content!.map((c) => c.marks?.[0]?.type ?? null)).toEqual([
      null,
      "bold",
      null,
      "italic",
      null,
    ]);
    expect(nodes[2].content).toHaveLength(2);
  });
});

describe("markdownToNodes reads like prose", () => {
  const texts = (md: string) =>
    markdownToNodes(md).map((n) => (n.content ?? []).map((c) => c.text ?? "").join(""));

  it("joins lines that have no blank line between them", () => {
    expect(texts("Birinchi qator\nikkinchi qator.\n\nYangi abzats.")).toEqual([
      "Birinchi qator ikkinchi qator.",
      "Yangi abzats.",
    ]);
  });

  it("gathers a sentence-per-line column into paragraphs", () => {
    const md = Array.from({ length: 7 }, (_, i) => `Gap ${i + 1}.`).join("\n\n");
    expect(texts(md)).toEqual(["Gap 1. Gap 2. Gap 3. Gap 4. Gap 5.", "Gap 6. Gap 7."]);
  });

  it("keeps headings, lists and audience questions apart", () => {
    const out = markdownToNodes("## Bob\n\nBir.\n\nIkki.\n\nUch.\n\n— Savol: qachon?\n\n- band");
    expect(out.map((n) => n.type)).toEqual(["heading", "paragraph", "paragraph", "bulletList"]);
  });
});

describe("text alignment", () => {
  it("keeps centre / right / justify on paragraphs and headings, drops anything else", async () => {
    const { sanitizeDoc } = await import("@/lib/writeup-doc");
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [{ type: "text", text: "a" }],
        },
        {
          type: "heading",
          attrs: { level: 2, textAlign: "justify" },
          content: [{ type: "text", text: "b" }],
        },
        { type: "paragraph", attrs: { textAlign: "left" }, content: [{ type: "text", text: "c" }] },
        {
          type: "paragraph",
          attrs: { textAlign: "x;color:red" },
          content: [{ type: "text", text: "d" }],
        },
      ],
    });
    expect(doc.content[0].attrs).toEqual({ textAlign: "center" });
    expect(doc.content[1].attrs).toEqual({ level: 2, textAlign: "justify" });
    expect(doc.content[2].attrs).toBeUndefined();
    expect(doc.content[3].attrs).toBeUndefined();
  });
});
