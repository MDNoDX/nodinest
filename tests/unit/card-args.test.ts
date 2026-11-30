import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {}, withUser: vi.fn() }));
const { TOOLS } = await import("@/server/ai/tools");

describe("a card a model wrote a little off still shows", () => {
  const ok = (a: unknown) => TOOLS.show_card.args.safeParse(a);
  it("too many / long steps are trimmed, empty ones dropped", () => {
    const r = ok({
      title: "Bosqichlar",
      steps: [
        ...Array.from({ length: 8 }, (_, i) => ({ title: `Qadam ${i + 1} ${"x".repeat(100)}` })),
        { title: "" },
      ],
      points: [],
      compare: { left: "", right: "", rows: [] },
    });
    expect(r.success).toBe(true);
    const d = r.data as { steps: { title: string }[]; points?: unknown; compare?: unknown };
    expect(d.steps).toHaveLength(6);
    expect(d.steps[0].title.length).toBeLessThanOrEqual(80);
    expect(d.points).toBeUndefined();
    expect(d.compare).toBeUndefined();
  });
  it("a quiz index given as text or out of range is fixed", () => {
    const r = ok({
      title: "Savol",
      quiz: { question: "Ilm nima?", options: ["A", "B", "C"], answer: "7" },
    });
    expect(r.success).toBe(true);
    expect((r.data as { quiz: { answer: number } }).quiz.answer).toBe(2);
  });
  it("steps given as plain strings", () => {
    const r = ok({ title: "Reja", steps: ["Örganiş", "Tafakkur"] });
    expect(r.success).toBe(true);
  });
});
