import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {}, withUser: vi.fn() }));
const { intervalsOf, segmentLength } = await import("@/server/ai/transcripts");

describe("transcript intervals", () => {
  it("segments meet every interval edge and stay short", () => {
    for (const iv of [60, 300, 600]) {
      const seg = segmentLength("transcript", iv);
      expect(seg).toBeLessThanOrEqual(90);
      expect(iv % seg).toBe(0);
    }
    expect(segmentLength("transcript", null)).toBe(90);
    expect(segmentLength("notes", null)).toBe(300);
  });
  it("splits a recording into intervals, the last one shorter", () => {
    expect(intervalsOf(780, 300)).toEqual([
      { from: 0, to: 300 },
      { from: 300, to: 600 },
      { from: 600, to: 780 },
    ]);
    expect(intervalsOf(60, 60)).toEqual([{ from: 0, to: 60 }]);
  });
});
