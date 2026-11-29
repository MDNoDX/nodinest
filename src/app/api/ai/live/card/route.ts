import type { NextRequest } from "next/server";
import { AppError } from "@/lib/errors";
import { z } from "zod";
import { liveCard, liveCardFromText } from "@/server/ai/live";
import { apiError, apiUser, json } from "../../../_utils";

export const runtime = "nodejs";

/** A show_card call of the live model → the card to draw (the same checks as in the chat). */
export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get("origin");
    if (origin && origin !== req.nextUrl.origin) throw new AppError("FORBIDDEN");
    const { user, ctx } = await apiUser();
    const args: unknown = await req.json();
    // No card came with the answer: one is made from its words.
    const text = z
      .object({
        fromText: z.object({
          heard: z.string().max(4000),
          reply: z.string().max(8000),
          shown: z.string().max(2000).default(""),
        }),
      })
      .safeParse(args);
    if (text.success)
      return json({
        card: await liveCardFromText(ctx, text.data.fromText, user.locale, user.timezone).catch(
          () => null,
        ),
      });
    return json({ card: await liveCard(ctx, args, user.locale, user.timezone) });
  } catch (err) {
    return apiError(err);
  }
}
