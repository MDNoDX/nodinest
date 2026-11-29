"use server";
import { z } from "zod";
import { coverFromLink } from "@/server/cover-link";
import { linkMedia } from "@/server/link-media";
import { run } from "./_run";

/** A cover from any link (a picture, a shop page, an image-search result, a video). */
export async function coverFromLinkAction(url: string) {
  return run(async ({ ctx }) => coverFromLink(ctx, z.string().trim().min(8).max(2000).parse(url)));
}

/** A lone link in a write-up becomes media (Enter pressed after it). */
export async function linkMediaAction(url: string, resourceId: string | null) {
  return run(async ({ ctx }) =>
    linkMedia(ctx, url, resourceId ? z.string().uuid().parse(resourceId) : null),
  );
}
