/**
 * The file store: Vercel Blob (private store, keys under `files/`), with a
 * folder on disk when the app runs without a Blob token (local dev, tests). A
 * file is kept in PARTS of ≤ PART_BYTES plus a small manifest under its own path:
 *   `<path>`          → JSON { size, contentType, parts: [bytes…], uploadedAt }
 *   `<path>~p<index>` → the bytes of one part
 * Parts let the browser upload big files through a function (a request body is
 * at most 4.5 MB on Vercel) and let reads serve byte ranges part by part, so
 * video seeking works. (The layout came from the Netlify Blobs months; every key
 * was carried over to Vercel Blob unchanged on 2026-11-29.)
 */
import "server-only";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** `files.bucket` of a file kept here. */
export const BLOB_BUCKET = "blob";

/** 3 MB: ~4 MB once base64-encoded, under Vercel's 4.5 MB request body limit. */
export const PART_BYTES = 3 * 1024 * 1024;

export type BlobManifest = {
  size: number;
  contentType: string;
  parts: number[];
  uploadedAt: string;
};

type Backend = {
  set(key: string, data: Uint8Array | string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  del(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
};

const partKey = (p: string, i: number) => `${p}~p${i}`;
/** Every key of ours lives under this folder of the store (old files keep their own paths). */
const ROOT = "files/";

/**
 * Production always uses Vercel Blob (a missing token throws instead of
 * quietly writing to a function's throwaway disk). Development and tests use
 * the disk store, so a test upload never lands in the live store; set
 * NN_REMOTE_BLOBS=1 to try the real store from this Mac, NN_LOCAL_BLOBS=1 to
 * keep `next start` on the disk.
 */
function useVercel() {
  if (process.env.NN_LOCAL_BLOBS === "1") return false;
  if (process.env.NODE_ENV === "production") return true;
  return process.env.NN_REMOTE_BLOBS === "1" && !!process.env.BLOB_READ_WRITE_TOKEN;
}

let backend: Promise<Backend> | null = null;
function store(): Promise<Backend> {
  backend ??= (async (): Promise<Backend> => {
    if (useVercel()) {
      const blob = await import("@vercel/blob");
      const token = process.env.BLOB_READ_WRITE_TOKEN;
      if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
      return {
        set: async (k, d) => {
          await blob.put(ROOT + k, typeof d === "string" ? d : Buffer.from(d), {
            access: "private",
            token,
            addRandomSuffix: false,
            allowOverwrite: true,
            contentType: typeof d === "string" ? "application/json" : "application/octet-stream",
            // Parts never change; a manifest is rewritten only by its own upload.
            cacheControlMaxAge: k.includes("~p") ? 31_536_000 : 60,
          });
        },
        get: async (k) => {
          // A manifest is read from the origin (it may have just been written);
          // parts never change and may come from the CDN.
          const r = await blob
            .get(ROOT + k, { access: "private", token, useCache: k.includes("~p") })
            .catch((e: unknown) => {
              if (e instanceof blob.BlobNotFoundError) return null;
              throw e;
            });
          if (!r || r.statusCode !== 200 || !r.stream) return null;
          return new Uint8Array(await new Response(r.stream).arrayBuffer());
        },
        del: async (k) => {
          await blob.del(ROOT + k, { token }).catch(() => {});
        },
        list: async (prefix) => {
          const keys: string[] = [];
          let cursor: string | undefined;
          do {
            const page = await blob.list({ prefix: ROOT + prefix, cursor, limit: 1000, token });
            for (const b of page.blobs) keys.push(b.pathname.slice(ROOT.length));
            cursor = page.hasMore ? page.cursor : undefined;
          } while (cursor);
          return keys;
        },
      };
    }
    // Without a Blob token: plain files under .blobs/ (gitignored). Keys are encoded
    // into one flat name each, so a key can never climb out of the folder.
    const dir = path.join(process.cwd(), ".blobs", "files");
    await mkdir(dir, { recursive: true });
    const file = (k: string) => path.join(dir, encodeURIComponent(k));
    return {
      set: (k, d) => writeFile(file(k), d),
      get: async (k) => {
        try {
          return new Uint8Array(await readFile(file(k)));
        } catch {
          return null;
        }
      },
      del: (k) => rm(file(k), { force: true }),
      list: async (prefix) =>
        (await readdir(dir)).map((n) => decodeURIComponent(n)).filter((k) => k.startsWith(prefix)),
    };
  })();
  return backend;
}

/** Uploads always work: Vercel Blob in production, a folder on disk elsewhere. */
export function blobStoreReady() {
  return process.env.BLOBS_DISABLED !== "1";
}

export async function putPart(p: string, index: number, bytes: Uint8Array) {
  if (bytes.byteLength > PART_BYTES) throw new Error("part too large");
  await (await store()).set(partKey(p, index), bytes);
}

/** Writes the manifest once every part is there; returns it, or null when a part is missing. */
export async function finishParts(p: string, contentType: string): Promise<BlobManifest | null> {
  const s = await store();
  const keys = await s.list(`${p}~p`);
  const count = keys.length;
  if (!count) return null;
  const parts: number[] = [];
  for (let i = 0; i < count; i++) {
    const b = await s.get(partKey(p, i));
    if (!b) return null;
    parts.push(b.byteLength);
  }
  const m: BlobManifest = {
    size: parts.reduce((a, b) => a + b, 0),
    contentType,
    parts,
    uploadedAt: new Date().toISOString(),
  };
  await s.set(p, JSON.stringify(m));
  return m;
}

/** Stores a whole file at once (server-side writers, the migration). */
export async function putFile(p: string, bytes: Uint8Array, contentType: string) {
  const s = await store();
  const parts: number[] = [];
  for (let off = 0, i = 0; off < bytes.byteLength || i === 0; off += PART_BYTES, i++) {
    const chunk = bytes.subarray(off, Math.min(off + PART_BYTES, bytes.byteLength));
    await s.set(partKey(p, i), chunk);
    parts.push(chunk.byteLength);
  }
  const m: BlobManifest = {
    size: bytes.byteLength,
    contentType,
    parts,
    uploadedAt: new Date().toISOString(),
  };
  await s.set(p, JSON.stringify(m));
  return m;
}

export async function headFile(p: string): Promise<BlobManifest | null> {
  const raw = await (await store()).get(p);
  if (!raw) return null;
  try {
    const m = JSON.parse(new TextDecoder().decode(raw)) as BlobManifest;
    return Array.isArray(m.parts) ? m : null;
  } catch {
    return null;
  }
}

/** Bytes [start, end] (inclusive) of a stored file, read part by part as they are needed. */
export function streamFile(p: string, m: BlobManifest, start = 0, end = m.size - 1) {
  let i = 0;
  let base = 0;
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      const s = await store();
      while (i < m.parts.length) {
        const len = m.parts[i];
        const from = base;
        const to = base + len - 1;
        const idx = i;
        i++;
        base += len;
        if (to < start) continue;
        if (from > end) break;
        const bytes = await s.get(partKey(p, idx));
        if (!bytes) {
          ctl.error(new Error("blob part missing"));
          return;
        }
        ctl.enqueue(bytes.subarray(Math.max(0, start - from), Math.min(len, end - from + 1)));
        return;
      }
      ctl.close();
    },
  });
}

export async function readWhole(p: string): Promise<Uint8Array | null> {
  const m = await headFile(p);
  if (!m) return null;
  return new Uint8Array(await new Response(streamFile(p, m)).arrayBuffer());
}

/** Removes a file: its manifest and every part (also parts of an upload never finished). */
export async function deleteBlob(p: string) {
  const s = await store();
  await s.del(p);
  for (const k of await s.list(`${p}~p`)) await s.del(k);
}

/** Paths of finished files and of upload parts under a prefix. */
export async function listBlobs(prefix: string) {
  const keys = await (await store()).list(prefix);
  const files = new Set<string>();
  const partsOf = new Set<string>();
  for (const k of keys) {
    const at = k.lastIndexOf("~p");
    if (at > 0 && /^\d+$/.test(k.slice(at + 2))) partsOf.add(k.slice(0, at));
    else files.add(k);
  }
  return { files: [...files], unfinished: [...partsOf].filter((p) => !files.has(p)) };
}
