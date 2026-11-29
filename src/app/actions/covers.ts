"use server";
import { z } from "zod";
import { coverFromLink } from "@/server/cover-link";
import { run } from "./_run";

/** A cover from any link (a picture, a shop page, an image-search result, a video). */
export async function coverFromLinkAction(url: string) {
  return run(async ({ ctx }) => coverFromLink(ctx, z.string().trim().min(8).max(2000).parse(url)));
}
