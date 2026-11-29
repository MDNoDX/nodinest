import "server-only";
/**
 * A lone link in a write-up, Enter pressed after it: what it becomes.
 *  - YouTube → the video in place;
 *  - a picture (or an image-search result) → the picture, kept as our own file;
 *  - an Instagram post / reel or a TikTok video → its own small frame;
 *  - anything else → a compact card (picture, title, site) that opens the link.
 */
import { z } from "zod";
import { db, type AppContext } from "@/db";
import { AppError } from "@/lib/errors";
import { EMBED_SRC } from "@/lib/writeup-doc";
import { youtubeIdFromUrl } from "@/lib/youtube";
import { keepPicture, pictureAt, unwrapImageLink } from "./cover-link";
import { enforceRateLimit } from "./rate-limit";
import { importUrlMetadata } from "./url-import";

export type LinkMedia =
  | { kind: "youtube"; videoId: string; title: string }
  | { kind: "image"; fileId: string; name: string }
  | { kind: "embed"; provider: "instagram" | "tiktok"; src: string; url: string }
  | { kind: "card"; url: string; title: string; site: string; imageFileId: string | null };

/** The frame of an Instagram / TikTok link, when it is one. */
export function embedOf(raw: string): { provider: "instagram" | "tiktok"; src: string } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, "");
  if (host === "instagram.com") {
    const m = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]{5,40})/.exec(u.pathname);
    if (!m) return null;
    const src = `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/embed`;
    return EMBED_SRC.instagram.test(src) ? { provider: "instagram", src } : null;
  }
  if (host === "tiktok.com") {
    const id = /\/video\/(\d{8,25})/.exec(u.pathname)?.[1];
    const src = id ? `https://www.tiktok.com/embed/v2/${id}` : "";
    return id && EMBED_SRC.tiktok.test(src) ? { provider: "tiktok", src } : null;
  }
  return null;
}

export async function linkMedia(
  ctx: AppContext,
  rawUrl: string,
  resourceId: string | null,
): Promise<LinkMedia> {
  const raw = z.string().trim().url().max(2000).parse(rawUrl);
  await enforceRateLimit(db, `link-media:${ctx.userId}`, 40, 600);
  const yt = youtubeIdFromUrl(raw);
  if (yt) {
    const meta = await importUrlMetadata(raw, ctx.userId).catch(() => null);
    return { kind: "youtube", videoId: yt, title: meta?.title ?? "" };
  }
  const frame = embedOf(raw);
  if (frame) return { kind: "embed", ...frame, url: raw };
  const link = unwrapImageLink(raw);
  const pic = await pictureAt(link);
  if (pic) {
    const name = decodeURIComponent(new URL(link).pathname.split("/").pop() ?? "") || "image";
    return { kind: "image", fileId: await keepPicture(ctx, pic, "media", resourceId), name };
  }
  const meta = await importUrlMetadata(raw, ctx.userId).catch((e: unknown) => {
    if (e instanceof AppError && e.code === "URL_BLOCKED") throw e;
    return null;
  });
  let imageFileId: string | null = null;
  if (meta?.image) {
    const img = await pictureAt(meta.image);
    if (img) imageFileId = await keepPicture(ctx, img, "media", resourceId).catch(() => null);
  }
  const host = new URL(raw).hostname.replace(/^www\./, "");
  return {
    kind: "card",
    url: raw,
    title: (meta?.title ?? host).slice(0, 300),
    site: (meta?.siteName ?? host).slice(0, 100),
    imageFileId,
  };
}
