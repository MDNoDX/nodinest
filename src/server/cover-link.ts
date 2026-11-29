import "server-only";
/**
 * A cover from any link: the picture itself, a shop or library page (its
 * og:image, JSON-LD image, the product's main picture…), a Google / Yandex /
 * Bing image-search link (the real picture behind it) or a YouTube video (its
 * thumbnail). The picture found is checked (a real image, not a tiny logo),
 * made a clean WebP and kept as OUR file, so a cover never breaks when the
 * other site changes. Every fetch goes through `safeFetch` (no private hosts).
 */
import sharp from "sharp";
import { db, withUser, type AppContext } from "@/db";
import { files } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { decodeEntities, extractMeta } from "@/lib/net/html";
import { safeFetch } from "@/lib/net/safe-fetch";
import { youtubeIdFromUrl } from "@/lib/youtube";
import { BLOB_BUCKET, putFile } from "./blob-store";
import { enforceRateLimit } from "./rate-limit";
import { isStorageConfigured, userPrefix } from "./storage";

const IMAGE_MAX = 15 * 1024 * 1024;
const PAGE_MAX = 2 * 1024 * 1024;
const IMAGE_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/tiff",
  "image/heic",
  "image/heif",
  "application/octet-stream",
];
/** Smaller than this on its short side is an icon or a logo, not a cover. */
const MIN_SIDE = 120;

/** The picture a search engine's result link stands for (or the link itself). */
export function unwrapImageLink(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim();
  }
  const host = u.hostname.replace(/^www\./, "");
  const param = (...names: string[]) => {
    for (const n of names) {
      const v = u.searchParams.get(n);
      if (v && /^https?:\/\//i.test(v)) return v;
    }
    return null;
  };
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return param("imgurl", "url", "q") ?? raw.trim();
  if (/(^|\.)yandex\.[a-z.]+$/.test(host) || host === "ya.ru")
    return param("img_url") ?? raw.trim();
  if (host === "bing.com") return param("mediaurl") ?? raw.trim();
  if (host === "duckduckgo.com") return param("u") ?? raw.trim();
  return raw.trim();
}

/** Picture links a page offers, best first (deduplicated, absolute). */
export function imageCandidates(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v !== "string" || !v.trim()) return;
    try {
      const url = new URL(decodeEntities(v.trim()), baseUrl);
      if ((url.protocol === "https:" || url.protocol === "http:") && !out.includes(url.href))
        out.push(url.href);
    } catch {
      /* not a link */
    }
  };
  const meta = extractMeta(html, baseUrl);
  const head = html.slice(0, 400_000);
  const metaContent = (key: string) =>
    head.match(
      new RegExp(
        `<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]*content=["']([^"']+)`,
        "i",
      ),
    )?.[1] ??
    head.match(
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${key}["']`,
        "i",
      ),
    )?.[1];
  // 1. What the page says its picture is.
  add(metaContent("og:image:secure_url"));
  add(meta.image);
  add(metaContent("twitter:image:src"));
  add(metaContent("image"));
  add(head.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)/i)?.[1]);
  // 2. Structured data (books, products, articles).
  const fromLd = (node: unknown, depth = 0): void => {
    if (!node || depth > 4) return;
    if (Array.isArray(node)) return node.forEach((n) => fromLd(n, depth + 1));
    if (typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    for (const k of ["image", "thumbnailUrl", "contentUrl"]) {
      const v = o[k];
      if (typeof v === "string") add(v);
      else if (Array.isArray(v))
        v.forEach((x) => (typeof x === "string" ? add(x) : fromLd(x, depth + 1)));
      else if (v && typeof v === "object")
        add((v as Record<string, unknown>).url ?? (v as Record<string, unknown>).contentUrl);
    }
    if (o["@graph"]) fromLd(o["@graph"], depth + 1);
  };
  fromLd(meta.jsonLd);
  // 3. Shops: Amazon's big picture, then pictures named like a cover / product.
  add(head.match(/data-old-hires=["']([^"']+)/i)?.[1]);
  const imgs = [...html.slice(0, 600_000).matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const score = (tag: string) => {
    const t = tag.toLowerCase();
    let s = 0;
    if (/cover|book|product|main|zoom|gallery|poster|muqova|kitob/.test(t)) s += 3;
    if (/logo|icon|avatar|sprite|banner|pixel|placeholder|ads?[-_]/.test(t)) s -= 5;
    const w = Number(t.match(/\bwidth=["']?(\d+)/)?.[1] ?? 0);
    const h = Number(t.match(/\bheight=["']?(\d+)/)?.[1] ?? 0);
    if (w && h) s += Math.min(3, Math.floor((w * h) / 60_000));
    if (h > w && w) s += 1; // portrait, like a cover
    return s;
  };
  const src = (tag: string) =>
    tag.match(/\b(?:data-src|data-lazy-src|data-original|src)=["']([^"']+)/i)?.[1] ??
    tag.match(/\bsrcset=["']([^"'\s,]+)/i)?.[1];
  imgs
    .map((tag) => ({ tag, s: score(tag) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 8)
    .forEach((x) => add(src(x.tag)));
  return out.slice(0, 14);
}

/** The bytes of a real picture behind `url` (null when it is not one). */
export async function pictureAt(url: string): Promise<Buffer | null> {
  const r = await safeFetch(url, {
    binary: true,
    maxBytes: IMAGE_MAX,
    timeoutMs: 15_000,
    accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
    allowTypes: IMAGE_TYPES,
  }).catch(() => null);
  if (!r?.bytes || r.status >= 400 || !IMAGE_TYPES.includes(r.contentType)) return null;
  const meta = await sharp(r.bytes, { failOn: "none" })
    .metadata()
    .catch(() => null);
  if (!meta?.width || !meta.height || Math.min(meta.width, meta.height) < MIN_SIDE) return null;
  return Buffer.from(r.bytes);
}

/**
 * Finds the cover behind a link and keeps it as the actor's own cover file.
 * Returns its file id and the link the picture came from.
 */
export async function coverFromLink(ctx: AppContext, raw: string) {
  if (!isStorageConfigured()) throw new AppError("STORAGE_UNAVAILABLE");
  await enforceRateLimit(db, `cover-link:${ctx.userId}`, 30, 600);
  const link = unwrapImageLink(raw);
  if (!/^https?:\/\//i.test(link)) throw new AppError("VALIDATION", "url");
  let bytes: Buffer | null = null;
  let from = link;
  const yt = youtubeIdFromUrl(link);
  if (yt) {
    for (const size of ["maxresdefault", "sddefault", "hqdefault"]) {
      from = `https://i.ytimg.com/vi/${yt}/${size}.jpg`;
      bytes = await pictureAt(from);
      if (bytes) break;
    }
  }
  if (!bytes) {
    // The link may already be the picture.
    bytes = await pictureAt(link);
    from = link;
  }
  if (!bytes) {
    const page = await safeFetch(link, { maxBytes: PAGE_MAX, timeoutMs: 15_000 }).catch(() => null);
    if (page && page.status < 400 && /html/i.test(page.contentType)) {
      for (const c of imageCandidates(page.body, page.url)) {
        bytes = await pictureAt(c);
        if (bytes) {
          from = c;
          break;
        }
      }
    }
  }
  if (!bytes) throw new AppError("VALIDATION", "no_image");
  const fileId = await keepPicture(ctx, bytes, "cover");
  return { fileId, from };
}

/**
 * Keeps a picture found on the web as the actor's own file: a clean WebP
 * (≤ 1400 × 2100), a cover (catalog) or a write-up's media.
 */
export async function keepPicture(
  ctx: AppContext,
  bytes: Buffer,
  purpose: "cover" | "media",
  resourceId: string | null = null,
) {
  const webp = await sharp(bytes, { failOn: "none" })
    .rotate()
    .resize({ width: 1400, height: 2100, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88, smartSubsample: true })
    .toBuffer();
  const path = `${userPrefix(ctx.userId, purpose)}${crypto.randomUUID()}.webp`;
  await putFile(path, new Uint8Array(webp), "image/webp");
  const [row] = await withUser(db, ctx, (tx) =>
    tx
      .insert(files)
      .values({
        ownerId: ctx.userId,
        bucket: BLOB_BUCKET,
        path,
        originalName: purpose === "cover" ? "cover.webp" : "image.webp",
        mimeType: "image/webp",
        sizeBytes: webp.byteLength,
        purpose,
        isCatalog: purpose === "cover",
        resourceId: purpose === "media" ? resourceId : null,
        uploadedAt: new Date(),
      })
      .returning({ id: files.id }),
  );
  return row.id;
}
