"use server";
import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import { after } from "next/server";
import { analyzeAudiobook, setAudioMode, setVoice } from "@/server/audiobook";
import { audiobookJobKey, cancelJob, readJob } from "@/server/jobs";
import { AppError } from "@/lib/errors";
import { run } from "./_run";
import { asLocale } from "@/i18n/config";

const id = z.string().uuid();

/**
 * Starts the preparation in the background and answers at once: the page
 * follows it (GET /api/jobs/audiobook) with a percent and Cancel, also after
 * leaving and coming back.
 */
export async function startAudiobookAction(resourceId: string, cast: boolean) {
  return run(async ({ ctx }) => {
    const rid = id.parse(resourceId);
    const cur = await readJob(audiobookJobKey(ctx.userId, rid));
    if (cur && (cur.state === "running" || cur.state === "cancelling"))
      throw new AppError("CONFLICT", "job_running");
    const locale = asLocale(await getLocale());
    after(async () => {
      const r = await analyzeAudiobook(ctx, rid, locale).catch(() => null);
      if (r && cast) await setAudioMode(ctx, rid, true).catch(() => null);
    });
    return { started: true };
  });
}

export async function cancelAudiobookAction(resourceId: string) {
  return run(async ({ ctx }) => cancelJob(audiobookJobKey(ctx.userId, id.parse(resourceId))));
}

export async function setAudioModeAction(resourceId: string, cast: boolean) {
  return run(async ({ ctx }) => {
    await setAudioMode(ctx, id.parse(resourceId), !!cast);
    revalidatePath(`/library/${resourceId}/audiobook`);
  });
}

export async function setVoiceAction(resourceId: string, speaker: string, voice: string) {
  return run(async ({ ctx }) =>
    setVoice(
      ctx,
      id.parse(resourceId),
      z.string().max(120).parse(speaker),
      z.string().max(40).parse(voice),
    ),
  );
}
