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
import { normalizeText } from "@/lib/normalize";
import { youtubeIdFromUrl } from "@/lib/youtube";
import { BLOB_BUCKET, putFile } from "./blob-store";
import { later } from "./later";
import { moveToTelegram, tgMoveOn } from "./tg-storage";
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

/** The words someone searched for (Google / Bing / Yandex / DuckDuckGo result links). */
export function searchQueryOf(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "");
  const engine =
    /(^|\.)google\.[a-z.]+$/.test(host) ||
    /(^|\.)yandex\.[a-z.]+$/.test(host) ||
    host === "ya.ru" ||
    host === "bing.com" ||
    host === "duckduckgo.com";
  if (!engine) return null;
  const q = u.searchParams.get("q") ?? u.searchParams.get("text") ?? u.searchParams.get("p");
  return q ? tidyQuery(q) : null;
}

/** Drops words that only say "a picture of a cover" from a search. */
export function tidyQuery(q: string) {
  const t = q
    .replace(
      /\b(book|cover|covers|image|images|photo|picture|png|jpe?g|pdf|hd|kitobi?|muqovasi?|rasmi?|obloshka|обложка|книга|книги|фото|картинк\w*)\b/giu,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  return t.length >= 2 ? t.slice(0, 160) : null;
}

/** An ISBN in a link (Amazon /dp/…, a shop's ?isbn=, a slug ending in one). */
export function isbnIn(raw: string): string | null {
  const s = decodeURIComponent(raw).replace(/-(?=\d)/g, "");
  const m13 = s.match(/(?:^|[^\d])(97[89]\d{10})(?!\d)/);
  if (m13) return m13[1];
  const m10 = s.match(/\/(?:dp|gp\/product|isbn|ISBN)[/=]?(\d{9}[\dXx])(?![\dA-Za-z])/);
  return m10 ? m10[1].toUpperCase() : null;
}

/** An Amazon product number (ASIN) in an amazon.* or amzn.* link. */
export function amazonAsin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!/(^|\.)amazon\.[a-z.]+$|(^|\.)amzn\.[a-z.]+$/.test(u.hostname)) return null;
    return (
      u.pathname
        .match(
          /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?![A-Z0-9])/i,
        )?.[1]
        ?.toUpperCase() ?? null
    );
  } catch {
    return null;
  }
}

/** A Google Books volume id (books.google.*?id=… or /books/edition/_/…). */
export function googleBooksId(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!/(^|\.)books\.google\.[a-z.]+$|(^|\.)google\.[a-z.]+$/.test(u.hostname)) return null;
    if (!u.pathname.startsWith("/books")) return null;
    return (
      u.searchParams.get("id") ??
      u.pathname.match(/\/books\/edition\/[^/]*\/([\w-]{8,})/)?.[1] ??
      null
    );
  } catch {
    return null;
  }
}

/** Words of a link's last path part ("atomic-odatlar-1162870" → "atomic odatlar"). */
export function slugWords(raw: string): string | null {
  try {
    const seg = new URL(raw.trim()).pathname.split("/").filter(Boolean).pop() ?? "";
    const words = decodeURIComponent(seg)
      .replace(/\.[a-z]{2,5}$/i, "")
      .split(/[-_+\s]+/)
      .filter((w) => /\p{L}{2,}/u.test(w) && !/\d{3,}/.test(w));
    return words.length >= 2 ? tidyQuery(words.join(" ")) : null;
  } catch {
    return null;
  }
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
/** The picture behind any link (null bytes when none was found). */
export async function findCover(
  raw: string,
  hint = "",
): Promise<{ bytes: Buffer | null; from: string }> {
  const link = unwrapImageLink(raw);
  if (!/^https?:\/\//i.test(link)) throw new AppError("VALIDATION", "url");
  const got = (url: string, bytes: Buffer | null) => (bytes ? { bytes, from: url } : null);
  const first = async (urls: string[]) => {
    for (const u of urls) {
      const b = await pictureAt(u);
      if (b) return { bytes: b, from: u };
    }
    return null;
  };

  // 1. Links that name their picture: a video, a Google Books volume, an
  //    Amazon product (Kindle books too), a pin, an ISBN — fast and exact.
  const yt = youtubeIdFromUrl(link);
  const gb = googleBooksId(link);
  const asin = amazonAsin(link);
  const isbn = isbnIn(link);
  const known = [
    ...(yt
      ? ["maxresdefault", "sddefault", "hqdefault"].map(
          (x) => `https://i.ytimg.com/vi/${yt}/${x}.jpg`,
        )
      : []),
    ...(gb ? googleBooksCovers(gb) : []),
    ...(asin ? [`https://images-na.ssl-images-amazon.com/images/P/${asin}.01.LZZZZZZZ.jpg`] : []),
    ...(isbn ? [`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`] : []),
  ];
  const exact = await first(known);
  if (exact) return exact;
  if (/(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$/.test(hostOf(link))) {
    const pin = await pinterestPicture(link);
    const p = pin ? got(pin, await pictureAt(pin)) : null;
    if (p) return p;
  }

  // 2. The link itself, then its page. A search engine's own page shows only
  //    small thumbnails: its words are searched at once instead.
  const searched = searchQueryOf(raw);
  const byTitle = (q: string | null) =>
    q
      ? coversByTitle(q)
          .then(bestCover)
          .catch(() => null)
      : Promise.resolve(null);
  const early = searched ? byTitle(searched) : null;
  const direct = await pictureAt(link);
  if (direct) return { bytes: direct, from: link };
  let pageTitle: string | null = null;
  if (!searched) {
    const page = await safeFetch(link, { maxBytes: PAGE_MAX, timeoutMs: 8_000 }).catch(() => null);
    if (page && page.status < 400 && /html/i.test(page.contentType)) {
      pageTitle = extractMeta(page.body, page.url).title;
      // The page's own pictures, best first, fetched together.
      const list = imageCandidates(page.body, page.url).slice(0, 8);
      const all = await Promise.all(list.map((u) => pictureAt(u).catch(() => null)));
      const k = all.findIndex(Boolean);
      if (k >= 0) return { bytes: all[k]!, from: list[k] };
    }
  }

  // 3. A search: what was searched, else the form's title, the page's title
  //    or the link's words.
  const best =
    (await early) ??
    (await byTitle(
      tidyQuery(hint) ??
        (pageTitle ? tidyQuery(pageTitle.split(/\s[|–—-]\s|\s:\s/)[0]) : null) ??
        slugWords(link),
    ));
  return best ? { bytes: best.bytes, from: best.url } : { bytes: null, from: link };
}

/** Not a cover: ads, video frames, avatars, logos. */
const NOT_COVER = /\/ads?\/|ytimg\.com|vthumb|\/avatar|logo|banner|sprite/i;

/**
 * The best of several found pictures: fetched together, the first sharp one
 * shaped like a book (taller than wide, ≥ 300 px across) wins, then any
 * book-shaped one, then the first real picture.
 */
async function bestCover(urls: string[]) {
  const list = urls.filter((u) => !NOT_COVER.test(u)).slice(0, 8);
  const got = await Promise.all(
    list.map(async (url) => {
      const bytes = await pictureAt(url);
      if (!bytes) return null;
      const m = await sharp(bytes, { failOn: "none" })
        .metadata()
        .catch(() => null);
      const tall = !!m?.width && !!m.height && m.height / m.width >= 1.15;
      return { url, bytes, tall, sharp: tall && Math.min(m!.width!, m!.height!) >= 300 };
    }),
  );
  const ok = got.filter((x): x is NonNullable<typeof x> => !!x);
  return ok.find((x) => x.sharp) ?? ok.find((x) => x.tall) ?? ok[0] ?? null;
}

export async function coverFromLink(ctx: AppContext, raw: string, hint = "") {
  if (!isStorageConfigured()) throw new AppError("STORAGE_UNAVAILABLE");
  await enforceRateLimit(db, `cover-link:${ctx.userId}`, 30, 600);
  const { bytes, from } = await findCover(raw, hint);
  if (!bytes) throw new AppError("VALIDATION", "no_image");
  const fileId = await keepPicture(ctx, bytes, "cover");
  return { fileId, from };
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** A Google Books volume's front cover, large first. */
function googleBooksCovers(id: string) {
  const e = encodeURIComponent(id);
  return [
    `https://books.google.com/books/publisher/content/images/frontcover/${e}?fife=w800-h1200`,
    `https://books.google.com/books/content?id=${e}&printsec=frontcover&img=1&zoom=1`,
  ];
}

/** The original pictures a Bing image-search page links to, in its order. */
export function bingPictures(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/\bm="(\{[^"]*\})"/g)) {
    try {
      const murl = (JSON.parse(decodeEntities(m[1])) as { murl?: string }).murl;
      if (murl && /^https?:\/\//.test(murl) && !out.includes(murl)) out.push(murl);
    } catch {
      /* not one of its picture tiles */
    }
  }
  return out;
}

/** A pin's picture through Pinterest's public oEmbed (the large copy). */
async function pinterestPicture(pin: string) {
  const r = await safeFetch(
    `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(pin)}`,
    { timeoutMs: 10_000, maxBytes: 200_000 },
  ).catch(() => null);
  if (!r || r.status >= 400) return null;
  try {
    const t = (JSON.parse(r.body) as { thumbnail_url?: string }).thumbnail_url;
    return t ? t.replace(/\/\d+x\//, "/736x/") : null;
  } catch {
    return null;
  }
}

/**
 * Covers of books matching a title (Open Library, then Google Books — both
 * public catalogues meant for programs), best match first.
 */
async function coversByTitle(q: string): Promise<string[]> {
  const enc = encodeURIComponent(q);
  // All three at once: the public book catalogues (exact covers, English and
  // other big languages) and an image search (shops and publishers: Uzbek and
  // Russian books are rarely in the catalogues).
  const [ol, gb, bing] = await Promise.all([
    safeFetch(`https://openlibrary.org/search.json?q=${enc}&limit=5&fields=cover_i,title`, {
      timeoutMs: 10_000,
      maxBytes: 400_000,
    }).catch(() => null),
    safeFetch(
      `https://www.googleapis.com/books/v1/volumes?q=${enc}&maxResults=5&fields=items(id,volumeInfo/title,volumeInfo/imageLinks)`,
      { timeoutMs: 10_000, maxBytes: 400_000 },
    ).catch(() => null),
    safeFetch(`https://www.bing.com/images/search?q=${encodeURIComponent(`${q} book cover`)}`, {
      timeoutMs: 10_000,
      maxBytes: PAGE_MAX,
    }).catch(() => null),
  ]);
  // A catalogue hit counts only when its title shares real words with the search.
  const words = new Set(
    normalizeText(q)
      .split(/\s+/)
      .filter((w) => w.length >= 4),
  );
  const need = Math.min(2, words.size);
  const matches = (title: unknown) =>
    typeof title === "string" &&
    new Set(
      normalizeText(title)
        .split(/\s+/)
        .filter((w) => words.has(w)),
    ).size >= need;
  const catalog: string[] = [];
  try {
    for (const d of (
      JSON.parse(ol?.body ?? "{}") as { docs?: { cover_i?: number; title?: string }[] }
    ).docs ?? [])
      if (d.cover_i && matches(d.title))
        catalog.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
  } catch {
    /* no answer */
  }
  try {
    const items =
      (
        JSON.parse(gb?.body ?? "{}") as {
          items?: { id: string; volumeInfo?: { title?: string; imageLinks?: object } }[];
        }
      ).items ?? [];
    for (const it of items)
      if (it.volumeInfo?.imageLinks && matches(it.volumeInfo.title))
        catalog.push(...googleBooksCovers(it.id));
  } catch {
    /* no answer */
  }
  const search = bing && bing.status < 400 ? bingPictures(bing.body).slice(0, 5) : [];
  // Catalogue covers first (exact); the search fills in what they do not have.
  return [...new Set([...catalog.slice(0, 3), ...search, ...catalog.slice(3)])].slice(0, 10);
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
  // No file stays in Blob: on to the Telegram store right after the answer.
  if (tgMoveOn()) later(() => moveToTelegram(row.id));
  return row.id;
}
