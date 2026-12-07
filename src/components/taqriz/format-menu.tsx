"use client";
/**
 * "Format": the text tools in one menu — style (text / chapter / subchapter),
 * bold, italic, underline, strike, lists and alignment. On a phone the toolbar
 * keeps only the everyday tools and this holds the rest; on a wide screen it
 * adds alignment. It never takes the editor's selection: select text, open
 * Format, tap a tool.
 */
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Strikethrough,
  Type,
  Underline as UnderlineIcon,
} from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { Tool } from "./tool";

type Info = {
  h2?: boolean;
  h3?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  bullet?: boolean;
  ordered?: boolean;
  align?: "left" | "center" | "right" | "justify";
} | null;

type Labels = Record<
  | "format"
  | "text"
  | "chapter"
  | "subchapter"
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "bullets"
  | "numbers"
  | "left"
  | "center"
  | "right"
  | "justify",
  string
>;

export function FormatMenu({
  editor,
  info,
  makeChapter,
  labels,
}: {
  editor: Editor;
  info: Info;
  makeChapter: (level: 2 | 3) => void;
  labels: Labels;
}) {
  const [open, setOpen] = useState(false);
  const run = (fn: () => void) => () => fn();
  const align = (a: "left" | "center" | "right" | "justify") =>
    run(() => editor.chain().focus().setTextAlign(a).run());
  const anyOn =
    info?.underline ||
    info?.strike ||
    info?.bullet ||
    info?.ordered ||
    (info?.align ?? "left") !== "left";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={labels.format}
          aria-label={labels.format}
          // Keeps the editor's selection: the tools act on the selected text.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            "flex h-8 items-center gap-1 rounded-md px-1.5 text-sm transition-colors",
            open || anyOn
              ? "bg-primary-soft text-primary"
              : "text-foreground/75 hover:bg-surface-2",
          )}
        >
          <Type className="size-4" />
          <span className="sm:hidden">{labels.format}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="border-border bg-surface data-[state=open]:animate-scale-in z-50 flex w-[min(19rem,calc(100vw-1rem))] flex-col gap-2 rounded-xl border p-2 shadow-xl"
        >
          <Row>
            <Tool
              label={labels.text}
              on={!info?.h2 && !info?.h3}
              onClick={run(() => editor.chain().focus().setParagraph().run())}
            >
              <Pilcrow className="size-4" />
            </Tool>
            <Tool label={labels.chapter} on={info?.h2} onClick={run(() => makeChapter(2))}>
              <Heading2 className="size-4" />
            </Tool>
            <Tool label={labels.subchapter} on={info?.h3} onClick={run(() => makeChapter(3))}>
              <Heading3 className="size-4" />
            </Tool>
          </Row>
          <Row>
            <Tool
              label={labels.bold}
              on={info?.bold}
              onClick={run(() => editor.chain().focus().toggleBold().run())}
            >
              <Bold className="size-4" />
            </Tool>
            <Tool
              label={labels.italic}
              on={info?.italic}
              onClick={run(() => editor.chain().focus().toggleItalic().run())}
            >
              <Italic className="size-4" />
            </Tool>
            <Tool
              label={labels.underline}
              on={info?.underline}
              onClick={run(() => editor.chain().focus().toggleUnderline().run())}
            >
              <UnderlineIcon className="size-4" />
            </Tool>
            <Tool
              label={labels.strike}
              on={info?.strike}
              onClick={run(() => editor.chain().focus().toggleStrike().run())}
            >
              <Strikethrough className="size-4" />
            </Tool>
            <Tool
              label={labels.bullets}
              on={info?.bullet}
              onClick={run(() => editor.chain().focus().toggleBulletList().run())}
            >
              <List className="size-4" />
            </Tool>
            <Tool
              label={labels.numbers}
              on={info?.ordered}
              onClick={run(() => editor.chain().focus().toggleOrderedList().run())}
            >
              <ListOrdered className="size-4" />
            </Tool>
          </Row>
          <Row>
            <Tool
              label={labels.left}
              on={(info?.align ?? "left") === "left"}
              onClick={align("left")}
            >
              <AlignLeft className="size-4" />
            </Tool>
            <Tool label={labels.center} on={info?.align === "center"} onClick={align("center")}>
              <AlignCenter className="size-4" />
            </Tool>
            <Tool label={labels.right} on={info?.align === "right"} onClick={align("right")}>
              <AlignRight className="size-4" />
            </Tool>
            <Tool label={labels.justify} on={info?.align === "justify"} onClick={align("justify")}>
              <AlignJustify className="size-4" />
            </Tool>
          </Row>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-wrap items-center gap-0.5">{children}</div>
);
