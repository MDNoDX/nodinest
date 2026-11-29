"use client";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ExternalLink, Film, Globe, Loader2, Music, Trash2, Type } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { transcribeAudioAction } from "@/app/actions/ai";

const fileAttrs = {
  fileId: { default: null },
  name: { default: "" },
};

/** An uploaded picture (private file). */
export const ImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => fileAttrs,
  parseHTML: () => [
    {
      tag: "img[data-file-id]",
      getAttrs: (el) => ({
        fileId: (el as HTMLElement).dataset.fileId,
        name: (el as HTMLElement).getAttribute("alt") ?? "",
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "img",
    {
      src: `/api/files/${node.attrs.fileId}`,
      alt: node.attrs.name,
      "data-file-id": node.attrs.fileId,
      class: "taqriz-image",
      loading: "lazy",
    },
  ],
});

/** A PDF / document chip. */
export const FileNode = Node.create({
  name: "file",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ ...fileAttrs, mime: { default: "" } }),
  parseHTML: () => [{ tag: "a[data-file-chip]" }],
  renderHTML: ({ node }) => [
    "a",
    {
      href: `/api/files/${node.attrs.fileId}`,
      target: "_blank",
      rel: "noopener",
      "data-file-chip": "",
      class: "taqriz-file",
    },
    `📎 ${node.attrs.name}`,
  ],
});

function AudioView({ node, editor, getPos, deleteNode, selected }: NodeViewProps) {
  const isVideo = node.type.name === "video";
  const t = useTranslations("taqriz");
  const [busy, setBusy] = useState(false);
  const toText = async () => {
    setBusy(true);
    const r = await transcribeAudioAction(node.attrs.fileId as string);
    setBusy(false);
    if (!r.ok || !r.data.text) return toast.error(t("noSpeech"));
    const at = (getPos() ?? 0) + node.nodeSize;
    const paragraphs = r.data.text
      .split(/\n{1,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => ({ type: "paragraph", content: [{ type: "text", text: p }] }));
    editor.chain().focus().insertContentAt(at, paragraphs).run();
    toast.success(t("transcribed"));
  };
  return (
    <NodeViewWrapper
      data-drag-handle
      className={`taqriz-audio not-prose my-3 flex flex-wrap items-center gap-2 rounded-xl border p-2.5 ${selected ? "border-primary" : "border-border"} bg-surface`}
      contentEditable={false}
    >
      {isVideo ? (
        <Film className="size-4 shrink-0 text-[var(--c-violet)]" />
      ) : (
        <Music className="size-4 shrink-0 text-[var(--c-rose)]" />
      )}
      <span className="text-muted min-w-0 flex-1 truncate text-xs">
        {node.attrs.name as string}
      </span>
      {isVideo ? (
        <video
          controls
          preload="metadata"
          playsInline
          src={`/api/files/${node.attrs.fileId}`}
          className="max-h-[420px] w-full rounded-lg bg-black"
        />
      ) : (
        <audio
          controls
          preload="metadata"
          src={`/api/files/${node.attrs.fileId}`}
          className="h-9 w-full"
        />
      )}
      <span className="flex w-full justify-end gap-1">
        <button
          type="button"
          onClick={() => void toText()}
          disabled={busy}
          className="text-primary hover:bg-primary-soft inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Type className="size-3.5" />}{" "}
          {busy ? t("transcribing") : t("toText")}
        </button>
        <button
          type="button"
          onClick={deleteNode}
          className="text-muted hover:text-danger hover:bg-surface-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
        >
          <Trash2 className="size-3.5" /> {isVideo ? t("removeVideo") : t("removeAudio")}
        </button>
      </span>
    </NodeViewWrapper>
  );
}

/** A voice note: plays inline; can be turned into text below it (the audio stays unless removed). */
export const AudioNode = Node.create({
  name: "audio",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => fileAttrs,
  parseHTML: () => [{ tag: "div[data-audio-file]" }],
  renderHTML: ({ node }) => ["div", { "data-audio-file": node.attrs.fileId }],
  addNodeView: () => ReactNodeViewRenderer(AudioView),
});

/** An uploaded video: plays inline; its speech can be turned into text below it. */
export const VideoNode = Node.create({
  name: "video",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => fileAttrs,
  parseHTML: () => [{ tag: "div[data-video-file]" }],
  renderHTML: ({ node }) => ["div", { "data-video-file": node.attrs.fileId }],
  addNodeView: () => ReactNodeViewRenderer(AudioView),
});

function YouTubeView({ node, deleteNode, selected }: NodeViewProps) {
  const t = useTranslations("taqriz");
  const id = node.attrs.videoId as string;
  return (
    <NodeViewWrapper
      data-drag-handle
      className={`not-prose my-3 max-w-[560px] rounded-xl border p-2 ${selected ? "border-primary" : "border-border"} bg-surface`}
      contentEditable={false}
    >
      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${id}`}
          title={(node.attrs.title as string) || "YouTube"}
          className="absolute inset-0 size-full"
          allow="encrypted-media; picture-in-picture; fullscreen"
          loading="lazy"
        />
      </div>
      <span className="mt-1 flex items-center gap-1">
        <Film className="size-3.5 shrink-0 text-[var(--c-violet)]" />
        <span className="text-muted min-w-0 flex-1 truncate text-xs">
          {(node.attrs.title as string) || `youtu.be/${id}`}
        </span>
        <button
          type="button"
          onClick={deleteNode}
          className="text-muted hover:text-danger hover:bg-surface-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
        >
          <Trash2 className="size-3.5" /> {t("removeVideo")}
        </button>
      </span>
    </NodeViewWrapper>
  );
}

/** A YouTube video placed in the text (privacy-enhanced embed). */
export const YouTubeNode = Node.create({
  name: "youtube",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ videoId: { default: null }, title: { default: "" } }),
  parseHTML: () => [
    {
      tag: "div[data-youtube]",
      getAttrs: (el) => ({ videoId: (el as HTMLElement).dataset.youtube }),
    },
  ],
  renderHTML: ({ node }) => ["div", { "data-youtube": node.attrs.videoId }],
  addNodeView: () => ReactNodeViewRenderer(YouTubeView),
});

/** A link made into a small card (picture, title, site): a click opens it. */
function LinkCardView({ node, deleteNode, selected }: NodeViewProps) {
  const t = useTranslations("taqriz");
  const { url, title, site, imageFileId } = node.attrs as {
    url: string;
    title: string;
    site: string;
    imageFileId: string | null;
  };
  return (
    <NodeViewWrapper
      data-drag-handle
      contentEditable={false}
      className={`not-prose group/card my-3 flex max-w-[520px] items-stretch overflow-hidden rounded-xl border ${selected ? "border-primary" : "border-border"} bg-surface`}
    >
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:bg-surface-2 flex min-w-0 flex-1 items-center gap-3 p-2 transition-colors"
      >
        <span className="bg-surface-2 grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg">
          {imageFileId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/files/${imageFileId}?w=160`}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <Globe className="text-muted size-6" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-semibold">{title || url}</span>
          <span className="text-muted mt-0.5 flex items-center gap-1 truncate text-xs">
            <ExternalLink className="size-3 shrink-0" /> {site || new URL(url).hostname}
          </span>
        </span>
      </a>
      <button
        type="button"
        onClick={deleteNode}
        aria-label={t("removeLink")}
        title={t("removeLink")}
        className="text-muted hover:text-danger hover:bg-surface-2 px-2 opacity-0 transition-opacity group-hover/card:opacity-100 focus:opacity-100 max-lg:opacity-100"
      >
        <Trash2 className="size-3.5" />
      </button>
    </NodeViewWrapper>
  );
}

export const LinkCardNode = Node.create({
  name: "linkCard",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    url: { default: "" },
    title: { default: "" },
    site: { default: "" },
    imageFileId: { default: null },
  }),
  parseHTML: () => [{ tag: "div[data-link-card]" }],
  renderHTML: ({ node }) => ["div", { "data-link-card": node.attrs.url }],
  addNodeView: () => ReactNodeViewRenderer(LinkCardView),
});

/** An Instagram post / reel or a TikTok video in its own small, tall frame. */
function EmbedView({ node, deleteNode, selected }: NodeViewProps) {
  const t = useTranslations("taqriz");
  const { src, url, provider } = node.attrs as { src: string; url: string; provider: string };
  return (
    <NodeViewWrapper
      data-drag-handle
      contentEditable={false}
      className={`not-prose my-3 w-[min(100%,340px)] rounded-xl border p-2 ${selected ? "border-primary" : "border-border"} bg-surface`}
    >
      <div className="relative h-[480px] w-full overflow-hidden rounded-lg bg-black">
        <iframe
          src={src}
          title={provider}
          className="absolute inset-0 size-full"
          allow="encrypted-media; picture-in-picture; fullscreen"
          loading="lazy"
        />
      </div>
      <span className="mt-1 flex items-center gap-1">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted hover:text-foreground min-w-0 flex-1 truncate text-xs capitalize"
        >
          {provider}
        </a>
        <button
          type="button"
          onClick={deleteNode}
          className="text-muted hover:text-danger hover:bg-surface-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
        >
          <Trash2 className="size-3.5" /> {t("removeVideo")}
        </button>
      </span>
    </NodeViewWrapper>
  );
}

export const EmbedNode = Node.create({
  name: "embed",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    provider: { default: "instagram" },
    src: { default: "" },
    url: { default: "" },
  }),
  parseHTML: () => [{ tag: "div[data-embed]" }],
  renderHTML: ({ node }) => ["div", { "data-embed": node.attrs.src }],
  addNodeView: () => ReactNodeViewRenderer(EmbedView),
});
