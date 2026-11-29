import { z } from "zod";
import { audiobookJobKey, readJob } from "@/server/jobs";
import { apiError, apiUser, json } from "../../_utils";

export const runtime = "nodejs";

/** How far the preparation of one audiobook is (the page asks while it runs). */
export async function GET(req: Request) {
  try {
    const { ctx } = await apiUser();
    const rid = z.string().uuid().parse(new URL(req.url).searchParams.get("id"));
    return json({ job: await readJob(audiobookJobKey(ctx.userId, rid)) });
  } catch (err) {
    return apiError(err);
  }
}
