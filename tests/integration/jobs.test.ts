import { afterAll, describe, expect, it, vi } from "vitest";
import { testDb } from "../helpers/db";
vi.mock("server-only", () => ({}));

const db = testDb();
afterAll(async () => {
  await db.$client.end();
});

describe("background jobs a person can leave and cancel", () => {
  it("runs, steps, refuses a second start, stops on cancel and is cleared", async () => {
    const j = await import("@/server/jobs");
    const key = `job:test:${crypto.randomUUID()}`;
    expect(await j.readJob(key)).toBeNull();
    expect(await j.startJob(key, "Sapiens")).toBe(true);
    expect(await j.startJob(key, "again")).toBe(false);
    await j.stepJob(key, 2, 8);
    expect(await j.readJob(key)).toMatchObject({
      state: "running",
      done: 2,
      total: 8,
      label: "Sapiens",
    });
    expect(await j.wantsStop(key)).toBe(false);
    await j.cancelJob(key);
    expect(await j.wantsStop(key)).toBe(true);
    await j.finishJob(key, "cancelled", null);
    expect((await j.readJob(key))?.state).toBe("cancelled");
    expect(await j.startJob(key, "new one")).toBe(true);
    await j.finishJob(key, "done", { created: 12, deck: "Sapiens" });
    expect(await j.readJob(key)).toMatchObject({ state: "done", result: { created: 12 } });
    await j.clearJob(key);
    expect(await j.readJob(key)).toBeNull();
  });
});
