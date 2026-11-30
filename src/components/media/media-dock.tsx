"use client";
import {
  GripHorizontal,
  Headphones,
  Keyboard,
  Video,
  Clock,
  Expand,
  FilePenLine,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { fmtClock } from "@/lib/clock";
import { postResume } from "@/lib/resume-client";
import {
  comboLabel,
  getShortcuts,
  matches,
  useIsApple,
  useShortcuts,
  type ShortcutId,
} from "@/lib/shortcuts";
import { Chip, IconBtn, macMedia, mediaHandlers, type DockState } from "./dock-parts";
import { getDockPrefs, setDockPrefs, useDockPrefs } from "./dock-prefs";

/**
 * A player that lives in the app shell, so a YouTube video or an audio /
 * video file keeps playing while the user moves to the taqriz, notes or
 * anywhere else. Keyboard (works while typing; Alt = ⌥ Option on a Mac): Alt+K play/pause,
 * Alt+J / Alt+L −5 s / +5 s, Alt+T insert a time stamp into the taqriz.
 * Resuming after a pause rewinds 2 s so no word is lost.
 */
export type DockSource =
  | { kind: "youtube"; id: string; title: string; resourceId: string }
  | { kind: "file"; src: string; video: boolean; title: string; resourceId: string };

type DockApi = DockState & {
  open: (s: DockSource, opts?: { at?: number; autoplay?: boolean }) => void;
  toggle: () => void;
  seekBy: (d: number) => void;
  seekTo: (t: number) => void;
  close: () => void;
  keyOf: (s: DockSource) => string;
  /**
   * Live audio of the playing file (not YouTube) for "listen and write";
   * null when the source cannot be captured (cross-origin file, YouTube).
   */
  captureStream: () => MediaStream | null;
};

const Ctx = createContext<DockApi | null>(null);
export const useMediaDock = () => useContext(Ctx);

const YT_ORIGIN = "https://www.youtube-nocookie.com";
const STORE = "nn:dock";
const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3];
/** YouTube's embedded player goes no faster than 2× (its available rates end there; checked). */
const YT_MAX_RATE = 2;
const keyOf = (s: DockSource) => (s.kind === "youtube" ? `yt:${s.id}` : `f:${s.src}`);

export { fmtClock };

/** Event the taqriz editor listens to; `handled` is set when it inserted the stamp. */
export type StampEvent = CustomEvent<{ label: string; seconds: number; handled: boolean }>;

export function MediaDockProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("dock");
  const [st, setSt] = useState<DockState>({
    source: null,
    playing: false,
    time: 0,
    duration: 0,
    rate: 1,
  });
  const [start, setStart] = useState({ at: 0, autoplay: true, n: 0 });
  const prefs = useDockPrefs();
  const mini = prefs.audioOnly;
  // Phones: the video is folded away unless asked for (it would cover half the page).
  const [phoneVideo, setPhoneVideo] = useState(false);
  const box = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const media = useRef<HTMLMediaElement>(null);
  const live = useRef(st);
  useEffect(() => {
    live.current = st;
  }, [st]);

  // ── YouTube: commands and state over postMessage (no external script) ──
  const yt = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args, id: 1, channel: "widget" }),
      YT_ORIGIN,
    );
  }, []);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== YT_ORIGIN || e.source !== frame.current?.contentWindow) return;
      let data: { event?: string; info?: Record<string, number> } | null = null;
      try {
        data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      const info = data?.info;
      if (!info || typeof info !== "object") return;
      setSt((s) => ({
        ...s,
        time: typeof info.currentTime === "number" ? info.currentTime : s.time,
        duration:
          typeof info.duration === "number" && info.duration > 0 ? info.duration : s.duration,
        rate: typeof info.playbackRate === "number" ? info.playbackRate : s.rate,
        playing:
          typeof info.playerState === "number"
            ? info.playerState === 1 || info.playerState === 3
            : s.playing,
      }));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const ytListen = () =>
    frame.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
      YT_ORIGIN,
    );

  const isYt = st.source?.kind === "youtube";
  const play = useCallback(() => {
    if (live.current.source?.kind === "youtube") yt("playVideo");
    else void media.current?.play().catch(() => {});
  }, [yt]);
  const pause = useCallback(() => {
    if (live.current.source?.kind === "youtube") yt("pauseVideo");
    else media.current?.pause();
  }, [yt]);
  const seekTo = useCallback(
    (sec: number) => {
      const d = live.current.duration;
      const to = Math.max(0, d ? Math.min(sec, d - 0.5) : sec);
      if (live.current.source?.kind === "youtube") yt("seekTo", [to, true]);
      else if (media.current) media.current.currentTime = to;
      setSt((s) => ({ ...s, time: to }));
    },
    [yt],
  );
  const seekBy = useCallback((d: number) => seekTo(live.current.time + d), [seekTo]);
  const toggle = useCallback(() => {
    if (live.current.playing) pause();
    else {
      if (live.current.time > 3) seekTo(live.current.time - 2);
      play();
    }
  }, [pause, play, seekTo]);
  const setRate = (r: number) => {
    if (isYt) yt("setPlaybackRate", [r]);
    else if (media.current) media.current.playbackRate = r;
    setSt((s) => ({ ...s, rate: r }));
  };

  const open = useCallback(
    (source: DockSource, opts?: { at?: number; autoplay?: boolean }) => {
      const same = live.current.source && keyOf(live.current.source) === keyOf(source);
      if (same) {
        if (!live.current.playing) {
          if (live.current.source?.kind === "youtube") yt("playVideo");
          else void media.current?.play().catch(() => {});
        }
        return;
      }
      setSt({ source, playing: false, time: opts?.at ?? 0, duration: 0, rate: 1 });
      setStart((p) => ({
        at: Math.floor(opts?.at ?? 0),
        autoplay: opts?.autoplay ?? true,
        n: p.n + 1,
      }));
    },
    [yt],
  );
  const close = useCallback(() => {
    setSt({ source: null, playing: false, time: 0, duration: 0, rate: 1 });
    try {
      sessionStorage.removeItem(STORE);
    } catch {
      /* storage unavailable */
    }
  }, []);

  // Survive a full reload of the tab (restored paused at the same second).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORE);
      if (!raw) return;
      const saved = JSON.parse(raw) as { source: DockSource; time: number };
      if (saved?.source) open(saved.source, { at: saved.time, autoplay: false });
    } catch {
      /* ignore */
    }
  }, [open]);
  const savedAt = useRef(0);
  useEffect(() => {
    if (!st.source) return;
    if (Math.abs(st.time - savedAt.current) < 5 && st.time !== 0) return;
    savedAt.current = st.time;
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ source: st.source, time: st.time }));
    } catch {
      /* storage unavailable */
    }
  }, [st.source, st.time]);

  const stamp = useCallback(() => {
    const seconds = Math.floor(live.current.time);
    const label = fmtClock(seconds);
    const ev = new CustomEvent("nn:media-stamp", {
      detail: { label, seconds, handled: false },
    }) as StampEvent;
    window.dispatchEvent(ev);
    if (!ev.detail.handled) {
      void navigator.clipboard?.writeText(`[${label}]`).catch(() => {});
      toast(t("stampCopied", { label }));
    }
  }, [t]);

  // Shortcuts (changeable in Settings) work everywhere, also inside the editor.
  // With nothing playing here, the Mac app forwards play/pause to macOS, so
  // the same key controls YouTube in another window, Mutolaa, Spotify, etc.
  // macOS has only a play/pause *toggle* key, so the state of that outside
  // player is tracked from the presses made here.
  const extPlaying = useRef(false);
  const sendExt = useCallback(() => {
    const send = macMedia("playpause");
    if (!send) return false;
    send();
    extPlaying.current = !extPlaying.current;
    return true;
  }, []);

  // "Pause while typing": the first key pauses, a short silence resumes
  // (the dock rewinds 2 s on resume, so no word is missed).
  const typePaused = useRef<"dock" | "ext" | null>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTypePause = () => {
    typePaused.current = null;
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = getShortcuts();
      const has = !!live.current.source;
      let act: (() => void) | null = null;
      if (matches(e, k.playPause))
        act = () => {
          cancelTypePause();
          if (has) toggle();
          else sendExt();
        };
      else if (has && matches(e, k.back5)) act = () => seekBy(-5);
      else if (has && matches(e, k.fwd5)) act = () => seekBy(5);
      else if (has && matches(e, k.stamp)) act = stamp;
      if (act) {
        e.preventDefault();
        e.stopPropagation();
        act();
        return;
      }
      const prefs = getDockPrefs();
      if (!prefs.typePause || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!(e.key.length === 1 || e.key === "Backspace" || e.key === "Enter" || e.key === "Delete"))
        return;
      const el = e.target as HTMLElement | null;
      const typing =
        !!el &&
        (el.isContentEditable ||
          el.tagName === "TEXTAREA" ||
          (el.tagName === "INPUT" && /^(text|search|)$/.test((el as HTMLInputElement).type)));
      if (!typing) return;
      if (!typePaused.current) {
        if (has && live.current.playing) {
          pause();
          typePaused.current = "dock";
        } else if (!has && extPlaying.current && sendExt()) {
          typePaused.current = "ext";
        } else return;
      }
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
      resumeTimer.current = setTimeout(
        () => {
          const was = typePaused.current;
          typePaused.current = null;
          if (was === "dock" && live.current.source && !live.current.playing) toggle();
          else if (was === "ext" && !extPlaying.current) sendExt();
        },
        Math.max(0.5, prefs.resumeAfter) * 1000,
      );
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggle, pause, seekBy, stamp, sendExt]);

  // Remember the second on the account (every 15 s while playing, on pause and
  // when the page closes), so any device continues from there.
  const savedRemote = useRef<{ key: string; t: number; playing: boolean } | null>(null);
  useEffect(() => {
    const src = st.source;
    if (!src || st.time < 1) return;
    const key = keyOf(src);
    const prev = savedRemote.current;
    const due =
      !prev ||
      prev.key !== key ||
      (st.playing && Math.abs(st.time - prev.t) >= 15) ||
      (prev.playing && !st.playing);
    if (!due) return;
    savedRemote.current = { key, t: st.time, playing: st.playing };
    postResume({ resourceId: src.resourceId, media: { source: src, seconds: st.time } });
  }, [st.source, st.time, st.playing]);
  useEffect(() => {
    const onHide = () => {
      const { source, time } = live.current;
      if (source && time >= 1)
        postResume({ resourceId: source.resourceId, media: { source, seconds: time } });
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  // Web Audio taps the element once; the sound still goes to the speakers.
  const audioCtx = useRef<AudioContext | null>(null);
  const taps = useRef(new WeakMap<HTMLMediaElement, MediaStream>());
  const captureStream = useCallback(() => {
    const el = media.current;
    const src = live.current.source;
    if (!el || src?.kind !== "file" || !src.src.startsWith("/")) return null;
    const known = taps.current.get(el);
    if (known) return known;
    try {
      audioCtx.current ??= new AudioContext();
      const ac = audioCtx.current;
      void ac.resume();
      const node = ac.createMediaElementSource(el);
      const dest = ac.createMediaStreamDestination();
      node.connect(ac.destination);
      node.connect(dest);
      taps.current.set(el, dest.stream);
      return dest.stream;
    } catch {
      return null;
    }
  }, []);

  const api = useMemo<DockApi>(
    () => ({ ...st, open, toggle, seekBy, seekTo, close, keyOf, captureStream }),
    [st, open, toggle, seekBy, seekTo, close, captureStream],
  );

  const s = st.source;
  const keys = useShortcuts();
  const apple = useIsApple();
  const kl = (id: ShortcutId) => comboLabel(keys[id], apple);

  // The dock's size: a button switches small ↔ large, its side edges drag to any
  // width (the video keeps 16:9); remembered on this device.
  const MIN_W = 300;
  const LARGE_W = 720;
  const maxW = () => Math.max(MIN_W, Math.min(1100, window.innerWidth - 16));
  const width = typeof window !== "undefined" ? Math.min(prefs.width ?? 380, maxW()) : 380;
  const big = width > 500;
  const startResize = (side: "left" | "right") => (e: React.PointerEvent) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const x0 = e.clientX;
    let w = r.width;
    setDragging(true);
    // Pinned by its top-left while resizing, so the grabbed edge follows the pointer.
    el.style.left = `${r.left}px`;
    el.style.top = `${r.top}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      w = Math.round(Math.max(MIN_W, Math.min(maxW(), r.width + (side === "right" ? dx : -dx))));
      el.style.width = `${w}px`;
      if (side === "left") el.style.left = `${r.right - w}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDragging(false);
      const box2 = el.getBoundingClientRect();
      setDockPrefs({ width: w, pos: { x: Math.round(box2.left), y: Math.round(box2.top) } });
      el.style.width = "";
      el.style.right = "";
      el.style.bottom = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const toggleSize = () => {
    const next = big ? 380 : Math.min(LARGE_W, maxW());
    // Grow towards the middle of the screen: keep the right edge where it was.
    const el = box.current;
    if (el && prefs.pos) {
      const r = el.getBoundingClientRect();
      setDockPrefs({ width: next, pos: { x: Math.max(8, r.right - next), y: r.top } });
    } else setDockPrefs({ width: next });
  };
  const videoBox = useRef<HTMLDivElement>(null);
  const fullscreen = () => {
    const el = videoBox.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  };

  // Drag the dock anywhere by its grip; the spot is remembered on this device.
  const clamp = (x: number, y: number, w = width, h = 140) => ({
    x: Math.round(Math.max(8, Math.min(x, window.innerWidth - w - 8))),
    y: Math.round(Math.max(64, Math.min(y, window.innerHeight - h - 8))),
  });
  const startDrag = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    let last = { x: r.left, y: r.top };
    setDragging(true);
    const move = (ev: PointerEvent) => {
      last = clamp(ev.clientX - dx, ev.clientY - dy, r.width, r.height);
      el.style.left = `${last.x}px`;
      el.style.top = `${last.y}px`;
      el.style.right = "auto";
      el.style.bottom = "auto";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDragging(false);
      setDockPrefs({ pos: last });
      el.style.right = "";
      el.style.bottom = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  // Keep a remembered spot on screen after the window shrinks.
  const [, bump] = useState(0);
  useEffect(() => {
    const onResize = () => bump((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const pos =
    prefs.pos && typeof window !== "undefined"
      ? clamp(prefs.pos.x, prefs.pos.y, Math.min(width, window.innerWidth - 24))
      : null;
  const video = s && (s.kind === "youtube" || s.video);
  const ytSrc =
    s?.kind === "youtube"
      ? `${YT_ORIGIN}/embed/${encodeURIComponent(s.id)}?enablejsapi=1&playsinline=1&rel=0&modestbranding=1` +
        `&autoplay=${start.autoplay ? 1 : 0}&start=${start.at}` +
        (typeof window !== "undefined"
          ? `&origin=${encodeURIComponent(window.location.origin)}`
          : "")
      : "";

  return (
    <Ctx.Provider value={api}>
      {children}
      {s && (
        <aside
          ref={box}
          aria-label={t("label")}
          style={{
            ...(pos ? { left: pos.x, top: pos.y } : {}),
            width: `min(${width}px, calc(100vw - 1rem))`,
          }}
          className={cn(
            "border-border bg-surface fixed z-40 overflow-hidden rounded-2xl border shadow-xl",
            !pos &&
              "right-2 bottom-[calc(var(--bottom-nav,0px)+0.5rem)] sm:right-5 lg:right-[calc(var(--ai-panel,0px)+1.25rem)] lg:bottom-5",
            dragging && "shadow-2xl select-none",
          )}
        >
          <div
            onPointerDown={startDrag}
            onDoubleClick={() => setDockPrefs({ pos: null })}
            title={t("drag")}
            className={cn(
              "bg-surface-2/70 text-muted relative flex h-7 touch-none items-center justify-center",
              dragging ? "cursor-grabbing" : "cursor-grab",
            )}
          >
            <GripHorizontal className="size-4" aria-hidden />
            {/* Size and full screen sit just left of close (video only, not on phones). */}
            {video && !mini && (
              <div className="absolute top-1/2 right-8 flex -translate-y-1/2 items-center gap-0.5 max-sm:hidden">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={toggleSize}
                  className="text-foreground/70 hover:bg-surface hover:text-foreground grid size-6 place-items-center rounded-full transition-colors"
                  aria-label={big ? t("smaller") : t("bigger")}
                  title={big ? t("smaller") : t("bigger")}
                >
                  {big ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={fullscreen}
                  className="text-foreground/70 hover:bg-surface hover:text-foreground grid size-6 place-items-center rounded-full transition-colors"
                  aria-label={t("fullscreen")}
                  title={t("fullscreen")}
                >
                  <Expand className="size-3.5" />
                </button>
              </div>
            )}
            {/* Close sits in the top-right corner, where every app keeps it. */}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={close}
              className="hover:bg-danger/15 hover:text-danger text-foreground/70 absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-full transition-colors"
              aria-label={t("close")}
              title={t("close")}
            >
              <X className="size-4" />
            </button>
          </div>
          {/* Side edges: drag to make the dock (and its video) any width. */}
          {["left", "right"].map((side) => (
            <div
              key={side}
              aria-hidden
              onPointerDown={startResize(side as "left" | "right")}
              onDoubleClick={() => setDockPrefs({ width: null })}
              className={cn(
                "absolute top-7 bottom-0 z-10 w-2 cursor-ew-resize touch-none max-sm:hidden",
                side === "left" ? "left-0" : "right-0",
              )}
            />
          ))}
          {/* The element stays mounted when minimised, so playback never stops. */}
          <div
            ref={videoBox}
            className={cn(
              "relative bg-black",
              video ? (mini ? "h-0" : "aspect-video") : "h-0",
              video && !mini && !phoneVideo && "max-sm:aspect-auto max-sm:h-0",
            )}
          >
            {s.kind === "youtube" ? (
              <iframe
                key={`${keyOf(s)}#${start.n}`}
                ref={frame}
                src={ytSrc}
                title={s.title}
                onLoad={ytListen}
                className={cn("absolute inset-0 size-full", dragging && "pointer-events-none")}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            ) : s.video ? (
              <video
                key={`${keyOf(s)}#${start.n}`}
                ref={media as React.RefObject<HTMLVideoElement>}
                src={s.src}
                playsInline
                autoPlay={start.autoplay}
                className="absolute inset-0 size-full"
                {...mediaHandlers(setSt, start.at)}
              />
            ) : (
              <audio
                key={`${keyOf(s)}#${start.n}`}
                ref={media as React.RefObject<HTMLAudioElement>}
                src={s.src}
                autoPlay={start.autoplay}
                {...mediaHandlers(setSt, start.at)}
              />
            )}
          </div>
          <div className="flex flex-col gap-1.5 px-3 pt-2 pb-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href={`/library/${s.resourceId}`}
                className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline"
                title={s.title}
              >
                {s.title}
              </Link>
              {video && !mini && (
                <button
                  type="button"
                  onClick={() => setPhoneVideo((v) => !v)}
                  className="text-muted hover:text-foreground shrink-0 rounded-md p-1 sm:hidden"
                  aria-label={phoneVideo ? t("hideVideo") : t("showVideo")}
                  aria-pressed={phoneVideo}
                >
                  <Video className="size-4" />
                </button>
              )}
              <Link
                href={`/library/${s.resourceId}/taqriz`}
                className="text-muted hover:text-foreground shrink-0 rounded-md p-1"
                title={t("writeTaqriz")}
                aria-label={t("writeTaqriz")}
              >
                <FilePenLine className="size-4" />
              </Link>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.floor(st.duration))}
              step={1}
              value={Math.min(Math.floor(st.time), Math.max(1, Math.floor(st.duration)))}
              onChange={(e) => seekTo(Number(e.target.value))}
              aria-label={t("position")}
              className="h-1 w-full accent-[var(--primary)]"
              disabled={!st.duration}
            />
            <div className="flex items-center gap-1">
              <IconBtn label={`${t("back5")} (${kl("back5")})`} onClick={() => seekBy(-5)}>
                <RotateCcw className="size-4" />
              </IconBtn>
              <button
                type="button"
                onClick={toggle}
                aria-label={`${st.playing ? t("pause") : t("play")} (${kl("playPause")})`}
                title={`${st.playing ? t("pause") : t("play")} (${kl("playPause")})`}
                className="bg-primary text-primary-foreground grid size-9 shrink-0 place-items-center rounded-full"
              >
                {st.playing ? (
                  <Pause className="size-4" />
                ) : (
                  <Play className="size-4 translate-x-px" />
                )}
              </button>
              <IconBtn label={`${t("fwd5")} (${kl("fwd5")})`} onClick={() => seekBy(5)}>
                <RotateCw className="size-4" />
              </IconBtn>
              <span className="text-muted ml-1 text-xs tabular-nums">
                {fmtClock(st.time)}
                {st.duration ? ` / ${fmtClock(st.duration)}` : ""}
              </span>
              <SpeedMenu
                rate={st.rate}
                rates={isYt ? RATES.filter((r) => r <= YT_MAX_RATE) : RATES}
                label={t("speed")}
                note={isYt ? t("ytMaxSpeed") : null}
                onPick={setRate}
              />
              <IconBtn label={`${t("stamp")} (${kl("stamp")})`} onClick={stamp}>
                <Clock className="size-4" />
              </IconBtn>
            </div>
            {/* Keyboard extras: not on phones (no keyboard, and the room is needed). */}
            <div className="flex flex-wrap items-center gap-1 max-sm:hidden">
              {video && (
                <Chip
                  onClick={() => setDockPrefs({ audioOnly: !mini })}
                  icon={mini ? <Video className="size-3.5" /> : <Headphones className="size-3.5" />}
                >
                  {mini ? t("showVideo") : t("audioOnly")}
                </Chip>
              )}
              <Chip
                onClick={() => setDockPrefs({ showKeys: !prefs.showKeys })}
                icon={<Keyboard className="size-3.5" />}
                pressed={prefs.showKeys}
              >
                {t("keysToggle")}
              </Chip>
              <Chip
                onClick={() => setDockPrefs({ typePause: !prefs.typePause })}
                icon={<Keyboard className="size-3.5" />}
                pressed={prefs.typePause}
                title={t("typePauseHint", { s: prefs.resumeAfter })}
              >
                {t("typePause")}
              </Chip>
            </div>
            {prefs.showKeys && (
              <p className="text-muted text-[11px] leading-tight max-sm:hidden">
                {t("keys", {
                  k: kl("playPause"),
                  j: kl("back5"),
                  l: kl("fwd5"),
                  t: kl("stamp"),
                })}
              </p>
            )}
          </div>
        </aside>
      )}
    </Ctx.Provider>
  );
}

/**
 * The speed button: a tap is one step faster (after the fastest it goes back
 * to 1×); holding it (or a right click) opens every speed to pick one.
 */
function SpeedMenu({
  rate,
  rates,
  label,
  note,
  onPick,
}: {
  rate: number;
  rates: number[];
  label: string;
  note: string | null;
  onPick: (r: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const hold = useRef<{ timer: number; opened: boolean }>({ timer: 0, opened: false });
  const step = () => {
    const next = rates.find((r) => r > rate + 0.01);
    onPick(next ?? 1);
  };
  return (
    <div className="relative ml-auto">
      <button
        type="button"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          hold.current.opened = false;
          hold.current.timer = window.setTimeout(() => {
            hold.current.opened = true;
            setOpen(true);
          }, 450);
        }}
        onPointerUp={() => window.clearTimeout(hold.current.timer)}
        onPointerLeave={() => window.clearTimeout(hold.current.timer)}
        onPointerCancel={() => window.clearTimeout(hold.current.timer)}
        onClick={() => {
          // A hold already opened the menu: that press is not also a step.
          if (hold.current.opened) return;
          if (open) return setOpen(false);
          step();
        }}
        onContextMenu={(e) => {
          // A phone's long press (or a right click) opens the speeds; the click after it is not a step.
          e.preventDefault();
          window.clearTimeout(hold.current.timer);
          hold.current.opened = true;
          setOpen(true);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="text-muted hover:text-foreground hover:bg-surface-2 min-w-9 touch-manipulation rounded-md px-1.5 py-1 text-xs font-semibold tabular-nums select-none"
        aria-label={label}
        title={label}
      >
        {rate}×
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="border-border bg-surface animate-scale-in absolute right-0 bottom-full z-20 mb-1 w-28 rounded-xl border p-1 shadow-xl">
            <ul role="listbox" aria-label={label} className="grid grid-cols-2 gap-0.5">
              {rates.map((r) => (
                <li key={r}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={r === rate}
                    onClick={() => {
                      onPick(r);
                      setOpen(false);
                    }}
                    className={cn(
                      "w-full rounded-lg px-1 py-1 text-xs font-semibold tabular-nums",
                      r === rate ? "bg-primary text-primary-foreground" : "hover:bg-surface-2",
                    )}
                  >
                    {r}×
                  </button>
                </li>
              ))}
            </ul>
            {note && <p className="text-muted px-1 pt-1 text-[10px] leading-tight">{note}</p>}
          </div>
        </>
      )}
    </div>
  );
}
