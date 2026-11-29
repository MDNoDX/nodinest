import "server-only";
/**
 * Background jobs a person started and may leave (study cards…): their state
 * lives in `job_progress` under a key of their own, so the page shows the
 * same progress after a reload, another page or another device, and a cancel
 * reaches the worker at its next step.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { jobProgress } from "@/db/schema";

export type JobState = "running" | "cancelling" | "cancelled" | "done" | "failed";
export type JobView = {
  state: JobState;
  done: number;
  total: number;
  label: string | null;
  result: unknown;
  updatedAt: string;
};

/** A job that has said nothing for this long is taken as dead (the function ended). */
const STALE_MS = 6 * 60_000;

export const cardsJobKey = (userId: string) => `job:cards:${userId}`;
export const audiobookJobKey = (userId: string, resourceId: string) =>
  `job:audiobook:${userId}:${resourceId}`;

/** Thrown between steps when the person cancelled the job. */
export class JobCancelled extends Error {}

/** What a worker gets: report a step, ask whether to stop. */
export type JobHooks = {
  step(done: number, total: number): Promise<void>;
  stop(): Promise<boolean>;
};

/** Hooks bound to one key (step errors never stop the work). */
export function jobHooks(key: string): JobHooks {
  return {
    step: (d, t) => stepJob(key, d, t).catch(() => {}),
    stop: () => wantsStop(key).catch(() => false),
  };
}

export async function readJob(key: string): Promise<JobView | null> {
  const [r] = await db.select().from(jobProgress).where(eq(jobProgress.key, key));
  if (!r?.state) return null;
  let state = r.state as JobState;
  if ((state === "running" || state === "cancelling") && Date.now() - +r.updatedAt > STALE_MS)
    state = "failed";
  return {
    state,
    done: r.done,
    total: r.total,
    label: r.label,
    result: state === "failed" && !r.result ? { code: "TIMEOUT" } : r.result,
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Starts a job; false when one is already running under this key. */
export async function startJob(key: string, label: string) {
  const cur = await readJob(key);
  if (cur && (cur.state === "running" || cur.state === "cancelling")) return false;
  await db
    .insert(jobProgress)
    .values({ key, done: 0, total: 0, state: "running", label, result: null })
    .onConflictDoUpdate({
      target: jobProgress.key,
      set: { done: 0, total: 0, state: "running", label, result: null, updatedAt: new Date() },
    });
  return true;
}

export async function stepJob(key: string, done: number, total: number) {
  await db
    .update(jobProgress)
    .set({ done, total, updatedAt: new Date() })
    .where(eq(jobProgress.key, key));
}

export async function finishJob(
  key: string,
  state: "done" | "failed" | "cancelled",
  result: unknown,
) {
  await db
    .update(jobProgress)
    .set({ state, result: result as object, updatedAt: new Date() })
    .where(eq(jobProgress.key, key));
}

/** Asks a running job to stop at its next step. */
export async function cancelJob(key: string) {
  await db
    .update(jobProgress)
    .set({ state: "cancelling", updatedAt: new Date() })
    .where(sql`${jobProgress.key} = ${key} and ${jobProgress.state} = 'running'`);
}

export async function wantsStop(key: string) {
  const [r] = await db
    .select({ state: jobProgress.state })
    .from(jobProgress)
    .where(eq(jobProgress.key, key));
  return r?.state === "cancelling";
}

/** The person has seen how it ended: the row goes. */
export async function clearJob(key: string) {
  await db.delete(jobProgress).where(eq(jobProgress.key, key));
}
