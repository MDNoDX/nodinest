import { cardsJobKey, readJob } from "@/server/jobs";
import { apiError, apiUser, json } from "../../_utils";

export const runtime = "nodejs";

/** The person's card-making job: how far it is (the page asks every 1.5 s while it runs). */
export async function GET() {
  try {
    const { ctx } = await apiUser();
    return json({ job: await readJob(cardsJobKey(ctx.userId)) });
  } catch (err) {
    return apiError(err);
  }
}
