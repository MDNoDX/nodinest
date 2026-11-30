"use client";
import { ChevronDown, Maximize2, Mic, MicOff, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { VisualCard, type Visual } from "./visual-card";
import { VoiceOrb, type OrbState } from "./voice-orb";
import { matchOption, wantsCard } from "@/lib/live-card";

/** A card from the talk: confirmed by a button here, or by saying yes / no. */
export type TurnAction = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: "proposed" | "completed" | "failed" | "rejected";
  error?: string;
};

type Event =
  | { t: "heard"; heard: string }
  | { t: "conv"; conversationId: string }
  | { t: "text"; piece: string }
  | { t: "audio"; audio: string }
  | { t: "pcm"; audio: string; rate: number }
  | { t: "visual"; visual: Visual }
  | {
      t: "done";
      reply: string;
      conversationId: string | null;
      visuals: Visual[];
      actions?: TurnAction[];
    }
  | { t: "error"; code: string };

/** The browser's own recogniser, only for the words shown while you speak. */

/** Loudness 0…1 of an analyser (RMS of the waveform). */
function rms(a: AnalyserNode | null, buf: Uint8Array<ArrayBuffer>) {
  if (!a) return 0;
  a.getByteTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    s += v * v;
  }
  return Math.min(1, Math.sqrt(s / buf.length) * 3.2);
}

const SPEECH_START = 0.09; // loudness that counts as speaking
const SPEECH_MIN_MS = 160; // shorter sounds are clicks, not speech
const SILENCE_MS = 480; // pause that ends the user's turn
const MAX_MS = 45_000;
const BARGE_LEVEL = 0.12; // speaking over the answer stops it (normal speech, not a shout)…
const BARGE_MS = 300; // …after this long; clearly louder than the answer's own echo
const BARGE_GRACE_MS = 600; // the speakers start: the mic hears them first

/** The microphone at 16 kHz, 16-bit (what Gemini Live hears), as base64. */
function toPcm16(chunks: Float32Array[], rate: number) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(len);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  const ratio = rate / 16000;
  const out = new Int16Array(Math.floor(len / ratio));
  for (let i = 0; i < out.length; i++) {
    const at = i * ratio;
    const j = Math.floor(at);
    const v = all[j] + ((all[j + 1] ?? all[j]) - all[j]) * (at - j);
    out[i] = Math.max(-1, Math.min(1, v)) * 0x7fff;
  }
  let bin = "";
  const bytes = new Uint8Array(out.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

type LiveSession = {
  sendRealtimeInput: (p: { audio: { data: string; mimeType: string } }) => void;
  sendToolResponse: (p: {
    functionResponses: {
      id?: string;
      name?: string;
      response: Record<string, unknown>;
      scheduling?: string;
    }[];
  }) => void;
  sendClientContent: (p: {
    turns: { role: string; parts: { text: string }[] }[];
    turnComplete: boolean;
  }) => void;
  close: () => void;
};

/**
 * Live voice talk (like a phone call). First choice: Gemini Live — the
 * microphone streams to Google and the answer's voice streams back (first
 * sound in about half a second; Google hears when you stop, and speaking over
 * the answer stops it). If Live cannot start, the classic way: it listens,
 * notices when you stop speaking, sends the recording, says the answer
 * sentence by sentence, then listens again. The mic button pauses listening.
 */
const cardKey = (v: Visual) => JSON.stringify(v).slice(0, 200);

/** The card on the live screen: comes in, can be closed, fades out when the talk moves on. */
function CardFrame({
  v,
  leaving,
  onClose,
  label,
  picked,
  onPick,
}: {
  v: Visual;
  leaving: boolean;
  onClose: () => void;
  label: string;
  picked: number | null;
  onPick: (i: number) => void;
}) {
  return (
    <div
      className={cn(
        "animate-scale-in relative transition-all duration-300",
        leaving && "translate-y-2 scale-95 opacity-0",
      )}
    >
      <VisualCard v={v} floating picked={picked} onPick={onPick} />
      <button
        type="button"
        onClick={onClose}
        aria-label={label}
        className="absolute top-2 right-2 grid size-8 touch-manipulation place-items-center rounded-full bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

/**
 * The audio of a live talk must start inside the tap that opens it: Safari
 * (and the Mac / phone apps) keep an AudioContext made later asleep, so the
 * microphone would send silence until another tap. The button that opens the
 * talk calls this; the talk then takes this context.
 */
let primed: AudioContext | null = null;
export function primeLiveAudio() {
  try {
    primed?.close().catch(() => {});
    primed = new AudioContext();
    void primed.resume().catch(() => {});
  } catch {
    primed = null;
  }
}

export function VoiceTalk({
  conversationId,
  onTurn,
  onClose,
  cards: actionCards,
  minimized = false,
  onMinimize,
  onRestore,
}: {
  conversationId: string | null;
  onTurn: (t: {
    heard: string;
    reply: string;
    conversationId: string;
    visuals: Visual[];
    actions: TurnAction[];
  }) => void;
  onClose: () => void;
  /** Cards waiting for the user, drawn by the chat (the same buttons as there). */
  cards?: React.ReactNode;
  /** In the background: a small player at the bottom while the person uses the site. */
  minimized?: boolean;
  onMinimize?: () => void;
  onRestore?: () => void;
}) {
  const t = useTranslations("assistant");
  const te = useTranslations("errors");
  const [state, setState] = useState<OrbState>("idle");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cards, setCards] = useState<Visual[]>([]);
  /** The card is fading out (then it is gone). */
  const [leaving, setLeaving] = useState(false);
  /** The browser kept the audio asleep: one tap anywhere starts it. */
  const [asleep, setAsleep] = useState(false);
  /** The option picked on the quiz card on the screen (by a tap or by voice). */
  const [quizPick, setQuizPick] = useState<number | null>(null);
  /** The talk's own limit / quota message (shown big, not as a small error). */
  const [limit, setLimit] = useState<string | null>(null);
  // One voice for everyone: a calm male voice.
  const voice = "male" as const;

  // The parent re-renders on every turn; none of that may restart the audio.
  const cb = useRef({ onTurn, onClose, t, te, minimized });
  useEffect(() => {
    cb.current = { onTurn, onClose, t, te, minimized };
  });

  const r = useRef({
    stream: null as MediaStream | null,
    ctx: null as AudioContext | null,
    mic: null as AnalyserNode | null,
    out: null as AnalyserNode | null,
    rec: null as MediaRecorder | null,
    /** Which answer is current: speaking over one moves this on. */
    turn: 0,
    abort: null as AbortController | null,
    sources: new Set<AudioBufferSourceNode>(),
    nextAt: 0,
    decoding: Promise.resolve(),
    barge: 0,
    /** Wakes the wait for the end of the answer. */
    wake: null as null | (() => void),
    conv: conversationId,
    closed: false,
    buf: new Uint8Array(1024),
    state: "idle" as OrbState,
    muted: false,
    voice,
    /** The current `listen` (it restarts itself after each answer). */
    listen: null as null | (() => Promise<void>),
    /** Gemini Live, when it is the engine (null = the classic way). */
    live2: null as LiveSession | null,
    tap: null as AudioWorkletNode | null,
    heard: "",
    reply: "",
    /** A new voice: the live session is being replaced, not lost. */
    switching: false,
    /** A card came during this answer (else one may be made from its words). */
    cardThisTurn: false,
    /** The card on the screen now (a new one must not repeat it). */
    shown: null as Visual | null,
    /** Bumped by every new card: a pending fade-out of an older one is dropped. */
    cardGen: 0,
    /** Answers since the card came that did not need it (one → it goes). */
    cardAge: 0,
    hideTimer: 0,
    /** The quiz on the screen already has its answer (by tap or by voice). */
    quizPicked: false,
    /** Live sessions re-opened in a row after Google closed one. */
    liveRetries: 0,
    /** Starts a new live session (set once startLive exists). */
    restart: null as null | (() => Promise<boolean>),
  });
  useEffect(() => {
    r.current.shown = cards[0] ?? null;
    r.current.state = state;
    r.current.muted = muted;
    r.current.voice = voice;
  });

  /** A new card takes the screen (the old one goes at once). */
  const showCard = useCallback((card: Visual) => {
    const x = r.current;
    x.cardGen++;
    x.cardAge = 0;
    window.clearTimeout(x.hideTimer);
    x.quizPicked = false;
    setQuizPick(null);
    setLeaving(false);
    setCards([card]);
  }, []);

  /** The card fades out (after `delay` ms: the answer's voice ends first). */
  const hideCard = useCallback((delay = 0) => {
    const x = r.current;
    const gen = x.cardGen;
    window.clearTimeout(x.hideTimer);
    x.hideTimer = window.setTimeout(() => {
      if (x.cardGen !== gen || x.closed) return;
      setLeaving(true);
      x.hideTimer = window.setTimeout(() => {
        if (x.cardGen !== gen) return;
        setCards([]);
        setLeaving(false);
      }, 350);
    }, delay);
  }, []);

  /**
   * After an answer: one that needed no card (and made none) means the talk
   * moved on, so the card on the screen leaves once the voice has finished.
   */
  const afterAnswer = useCallback(
    (hadCard: boolean, needed: boolean) => {
      const x = r.current;
      if (hadCard || needed || !x.shown) return;
      x.cardAge++;
      if (x.cardAge < 1) return;
      const left = Math.max(0, (x.nextAt - (x.ctx?.currentTime ?? 0)) * 1000);
      hideCard(left + 1800);
    },
    [hideCard],
  );

  const level = useCallback(() => {
    const s = r.current.state;
    return rms(
      s === "speaking" ? r.current.out : s === "listening" ? r.current.mic : null,
      r.current.buf,
    );
  }, []);

  const stopAudio = useCallback(() => {
    const x = r.current;
    window.clearInterval(x.barge);
    x.sources.forEach((src) => {
      try {
        src.stop();
      } catch {
        /* already over */
      }
    });
    x.sources.clear();
    x.nextAt = 0;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    x.wake?.();
  }, []);

  /** Cuts the answer short and listens at once. */
  const hush = useCallback(() => {
    const x = r.current;
    x.turn++;
    x.abort?.abort();
    stopAudio();
    if (x.live2) return setState("listening");
    void x.listen?.();
  }, [stopAudio]);

  /** While the answer plays, a voice over it stops it. */
  const watchBarge = useCallback(() => {
    const x = r.current;
    window.clearInterval(x.barge);
    if (x.live2) return; // Gemini Live hears a voice over the answer itself
    let since = 0;
    const began = performance.now();
    x.barge = window.setInterval(() => {
      const now = performance.now();
      if (x.muted || now - began < BARGE_GRACE_MS) return;
      // Only a voice clearly louder than what the speakers are playing.
      // The echo reaches the mic much weaker than the speakers play it (echo cancellation).
      if (rms(x.mic, x.buf) < Math.max(BARGE_LEVEL, rms(x.out, x.buf) * 0.55)) since = 0;
      else if (!since) since = now;
      else if (now - since > BARGE_MS) hush();
    }, 40);
  }, [hush]);

  /** Queues one spoken piece right after the previous one. */
  const play = useCallback(
    (b64: string, turn: number) => {
      const x = r.current;
      x.decoding = x.decoding.then(async () => {
        const ctx = x.ctx;
        if (!ctx || turn !== x.turn || !x.out) return;
        if (ctx.state === "suspended") await ctx.resume().catch(() => {});
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const buf = await ctx.decodeAudioData(bytes.buffer).catch(() => null);
        if (!buf || turn !== x.turn) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(x.out);
        // A new run of speech starts a little ahead, so a late network piece
        // does not leave a gap (the voice "freezing"); later pieces follow on.
        const fresh = x.nextAt < ctx.currentTime + 0.01;
        const at = fresh ? ctx.currentTime + 0.15 : x.nextAt;
        src.start(at);
        x.nextAt = at + buf.duration;
        x.sources.add(src);
        src.onended = () => x.sources.delete(src);
        if (x.sources.size === 1) {
          setState("speaking");
          watchBarge();
        }
      });
    },
    [watchBarge],
  );

  /** A piece of raw speech: joined to the previous one without a gap. */
  const playPcm = useCallback(
    (b64: string, rate: number, turn: number) => {
      const x = r.current;
      x.decoding = x.decoding.then(() => {
        const ctx = x.ctx;
        if (!ctx || turn !== x.turn || !x.out) return;
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
        const buf = ctx.createBuffer(1, samples.length, rate);
        buf.getChannelData(0).set(Float32Array.from(samples, (v) => v / 32768));
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(x.out);
        const at = Math.max(ctx.currentTime + 0.03, x.nextAt);
        src.start(at);
        x.nextAt = at + buf.duration;
        x.sources.add(src);
        src.onended = () => x.sources.delete(src);
        if (x.sources.size === 1) {
          setState("speaking");
          watchBarge();
        }
      });
    },
    [watchBarge],
  );

  /** Sends the recording and follows the answer as it arrives. */
  const ask = useCallback(
    async (blob: Blob) => {
      const x = r.current;
      setState("thinking");
      const turn = ++x.turn;
      const ac = new AbortController();
      x.abort = ac;
      const b64 = await new Promise<string>((ok) => {
        const fr = new FileReader();
        fr.onload = () => ok(String(fr.result).split(",")[1] ?? "");
        fr.readAsDataURL(blob);
      });
      const res = await fetch("/api/ai/voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          audio: b64,
          mime: blob.type || "audio/webm",
          conversationId: x.conv,
          voice: x.voice,
        }),
      }).catch(() => null);
      if (x.closed || turn !== x.turn) return;
      const fail = (code?: string) => {
        const { t: tt, te: tte } = cb.current;
        const text = code && tte.has(code) ? tte(code) : tt("voiceFailed");
        // A limit is said big (and listening stops); other failures stay small.
        if (code === "RATE_LIMITED" || code === "AI_QUOTA" || code === "PREMIUM_REQUIRED")
          setLimit(text);
        else setError(text);
        setState("idle");
      };
      if (!res?.ok || !res.body) {
        const code = ((await res?.json().catch(() => ({}))) as { error?: string })?.error;
        return fail(code);
      }
      setError(null);
      let heard = "";
      let reply = "";
      let spoken = false;
      const finish = (visuals: Visual[], actions: TurnAction[]) => {
        if (x.conv) cb.current.onTurn({ heard, reply, conversationId: x.conv, visuals, actions });
      };
      const handle = (e: Event) => {
        if (e.t === "heard") {
          heard = e.heard;
        } else if (e.t === "conv") x.conv = e.conversationId;
        else if (e.t === "visual") {
          // Shown while the answer is spoken; a new one replaces the old.
          showCard(e.visual);
        } else if (e.t === "text") {
          reply += e.piece;
        } else if (e.t === "audio") {
          spoken = true;
          play(e.audio, turn);
        } else if (e.t === "pcm") {
          spoken = true;
          playPcm(e.audio, e.rate, turn);
        } else if (e.t === "done") {
          reply = e.reply;
          x.conv = e.conversationId ?? x.conv;
          if (e.visuals.length) showCard(e.visuals[e.visuals.length - 1]);
          else afterAnswer(false, false);
          finish(e.visuals, e.actions ?? []);
        } else if (e.t === "error") fail(e.code);
      };
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let tail = "";
      let failed = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          tail += value;
          const lines = tail.split("\n");
          tail = lines.pop() ?? "";
          for (const line of lines)
            if (line) {
              const e = JSON.parse(line) as Event;
              failed ||= e.t === "error";
              handle(e);
            }
        }
      } catch {
        if (turn === x.turn) fail();
        else if (heard) finish([], []); // spoken over: keep what was said
        return;
      }
      await x.decoding;
      if (x.closed || turn !== x.turn || failed) return;
      if (!heard) return void x.listen?.();
      if (spoken) {
        const left = (x.nextAt - (x.ctx?.currentTime ?? 0)) * 1000;
        await new Promise<void>((done) => {
          x.wake = done;
          window.setTimeout(done, Math.max(0, left) + 60);
        });
      } else if (reply && "speechSynthesis" in window) {
        setState("speaking");
        watchBarge();
        await new Promise<void>((done) => {
          x.wake = done;
          const u = new SpeechSynthesisUtterance(reply.replace(/[*#`_-]/g, " "));
          u.lang = document.documentElement.lang || "uz";
          u.onend = () => done();
          u.onerror = () => done();
          speechSynthesis.speak(u);
        });
      }
      window.clearInterval(x.barge);
      if (!x.closed && turn === x.turn) void x.listen?.();
    },
    [play, playPcm, watchBarge, showCard, afterAnswer],
  );

  const listen = useCallback(async () => {
    const x = r.current;
    if (x.closed || x.muted || !x.stream) return;
    if (x.rec?.state === "recording") return;
    setState("listening");
    const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    const rec = new MediaRecorder(x.stream, mime ? { mimeType: mime } : undefined);
    x.rec = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    let loudMs = 0;
    let quietSince = 0;
    let floor = 1;
    const started = performance.now();
    const STEP = 40;
    const watch = window.setInterval(() => {
      const lv = rms(x.mic, x.buf);
      const now = performance.now();
      // The room's own noise is learned, so a fan does not keep the turn open.
      floor = Math.min(floor * 1.002 + 0.0002, Math.max(lv, 0.005));
      if (lv > Math.max(SPEECH_START, floor * 2.5)) {
        loudMs += STEP;
        quietSince = 0;
      } else if (loudMs >= SPEECH_MIN_MS) {
        quietSince ||= now;
        if (now - quietSince > SILENCE_MS) rec.stop();
      }
      if (now - started > MAX_MS || x.closed || x.muted) rec.stop();
    }, STEP);
    rec.onstop = () => {
      window.clearInterval(watch);
      if (x.closed) return;
      if (x.muted) return setState("idle");
      if (loudMs < SPEECH_MIN_MS) return void x.listen?.();
      void ask(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
    };
    rec.start(100);
  }, [ask]);

  useEffect(() => {
    r.current.listen = listen;
  }, [listen]);

  /** Starts Gemini Live; false when it cannot (then the classic way runs). */
  const startLive = useCallback(async (): Promise<boolean> => {
    const x = r.current;
    if (!x.ctx || !x.stream || typeof AudioWorkletNode === "undefined") return false;
    const res = await fetch("/api/ai/live", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId: x.conv, voice: x.voice }),
    }).catch(() => null);
    if (!res?.ok) {
      const code = ((await res?.json().catch(() => ({}))) as { error?: string })?.error;
      // A plan limit is the same for both ways: say it instead of trying the other.
      if (code === "PREMIUM_REQUIRED" || code === "RATE_LIMITED" || code === "AI_QUOTA") {
        setLimit(cb.current.te.has(code) ? cb.current.te(code) : cb.current.t("talkLimit"));
        setState("idle");
        return true;
      }
      return false;
    }
    const { token, model } = (await res.json()) as { token: string; model: string };
    if (x.closed) return true;
    let opened = false;
    try {
      const { GoogleGenAI, Modality, FunctionResponseScheduling } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } });
      const saveTurn = () => {
        const heard = x.heard.trim();
        const reply = x.reply.trim();
        x.heard = "";
        x.reply = "";
        const hadCard = x.cardThisTurn;
        x.cardThisTurn = false;
        if (!heard && !reply) return;
        // The voice spoke of the screen (or of a quiz) but drew nothing: the
        // card is made from what was said, so the screen never stays empty.
        const needed = !hadCard && wantsCard(heard, reply);
        afterAnswer(hadCard, needed);
        if (needed)
          void fetch("/api/ai/live/card", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              fromText: {
                heard,
                reply,
                shown: x.shown ? JSON.stringify(x.shown).slice(0, 2000) : "",
              },
            }),
          })
            .then((rr) => (rr.ok ? rr.json() : null))
            .then((d: { card?: Visual | null } | null) => {
              if (d?.card && !x.closed) showCard(d.card);
            })
            .catch(() => {});
        void fetch("/api/ai/live/turn", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId: x.conv, heard, reply }),
        })
          .then((rr) => (rr.ok ? rr.json() : null))
          .then((d: { conversationId?: string } | null) => {
            if (!d?.conversationId) return;
            x.conv = d.conversationId;
            cb.current.onTurn({
              heard,
              reply,
              conversationId: d.conversationId,
              visuals: [],
              actions: [],
            });
          })
          .catch(() => {});
      };
      const session = (await ai.live.connect({
        model,
        config: { responseModalities: [Modality.AUDIO] },
        callbacks: {
          onopen: () => {
            opened = true;
          },
          onmessage: (m: {
            serverContent?: {
              interrupted?: boolean;
              turnComplete?: boolean;
              modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
              inputTranscription?: { text?: string };
              outputTranscription?: { text?: string };
            };
            toolCall?: { functionCalls?: { id?: string; name?: string; args?: unknown }[] };
          }) => {
            const sc = m.serverContent;
            if (sc?.interrupted) {
              // Spoken over: the rest of this answer is dropped at once.
              x.turn++;
              stopAudio();
              setState("listening");
            }
            if (sc?.inputTranscription?.text) {
              if (x.reply) saveTurn(); // a new question after an answer
              x.heard += sc.inputTranscription.text;
              if (r.current.state !== "speaking") setState("listening");
              // A spoken answer to the quiz on the screen marks its option at once.
              const quiz = x.shown?.quiz;
              if (quiz && !x.quizPicked) {
                const i = matchOption(x.heard, quiz.options);
                if (i >= 0) {
                  x.quizPicked = true;
                  setQuizPick(i);
                }
              }
            }
            for (const part of sc?.modelTurn?.parts ?? []) {
              const d = part.inlineData;
              if (!d?.data) continue;
              const rate = Number(/rate=(\d+)/.exec(d.mimeType ?? "")?.[1] ?? 24000);
              playPcm(d.data, rate, x.turn);
            }
            if (sc?.outputTranscription?.text) {
              x.reply += sc.outputTranscription.text;
            }
            if (sc?.turnComplete) {
              x.liveRetries = 0;
              saveTurn();
              void x.decoding.then(() => {
                const left = (x.nextAt - (x.ctx?.currentTime ?? 0)) * 1000;
                window.setTimeout(
                  () => {
                    if (
                      !x.closed &&
                      x.live2 &&
                      r.current.state === "speaking" &&
                      x.sources.size === 0
                    )
                      setState("listening");
                  },
                  Math.max(0, left) + 80,
                );
              });
            }
            for (const call of m.toolCall?.functionCalls ?? []) {
              // Answered at once, so the voice goes on; the card is drawn when it comes.
              // SILENT: the card's answer must not make the voice say it all again.
              x.live2?.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: { shown: true },
                    scheduling: FunctionResponseScheduling.SILENT,
                  },
                ],
              });
              if (call.name === "show_card") x.cardThisTurn = true;
              if (call.name === "show_card")
                void fetch("/api/ai/live/card", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(call.args ?? {}),
                })
                  .then((rr) => (rr.ok ? rr.json() : null))
                  .then((d: { card?: Visual } | null) => {
                    const card = d?.card;
                    if (card) showCard(card);
                  })
                  .catch(() => {});
            }
          },
          onerror: () => {},
          onclose: (ev?: { reason?: string }) => {
            const was = x.live2;
            // Google ended it for a quota / limit: say so plainly, do not retry.
            if (/quota|exhaust|limit|resource|billing|429/i.test(ev?.reason ?? "")) {
              x.live2 = null;
              x.tap?.disconnect();
              x.tap = null;
              if (!x.closed) {
                saveTurn();
                stopAudio();
                setState("idle");
                setLimit(cb.current.t("talkLimit"));
              }
              return;
            }
            x.live2 = null;
            x.tap?.disconnect();
            x.tap = null;
            if (x.closed || !was) return;
            saveTurn();
            if (x.switching) return;
            stopAudio();
            // Closed by Google (time limit, network): a new live session goes
            // on with the same conversation; after a few failures in a row the
            // classic way carries on.
            if (x.liveRetries < 3 && x.restart) {
              x.liveRetries++;
              setState("thinking");
              void x.restart().then((ok) => {
                if (!ok && !x.closed) void x.listen?.();
              });
            } else void x.listen?.();
          },
        },
      })) as unknown as LiveSession;
      if (x.closed) {
        session.close();
        return true;
      }
      x.live2 = session;
      // The microphone, streamed in ~40 ms pieces.
      await x.ctx.audioWorklet.addModule("/live-mic.js");
      const tap = new AudioWorkletNode(x.ctx, "mic-tap");
      x.tap = tap;
      const src = x.ctx.createMediaStreamSource(x.stream);
      src.connect(tap);
      // A silent path to the speakers: some browsers run a node only when its output is pulled.
      const hushed = x.ctx.createGain();
      hushed.gain.value = 0;
      tap.connect(hushed).connect(x.ctx.destination);
      const rate = x.ctx.sampleRate;
      let pending: Float32Array[] = [];
      let have = 0;
      tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (!x.live2 || x.muted) return;
        pending.push(e.data);
        have += e.data.length;
        if (have < rate * 0.04) return;
        const data = toPcm16(pending, rate);
        pending = [];
        have = 0;
        try {
          x.live2.sendRealtimeInput({ audio: { data, mimeType: "audio/pcm;rate=16000" } });
        } catch {
          /* closing */
        }
      };
      setError(null);
      setState("listening");
      return opened || !!x.live2;
    } catch {
      x.live2 = null;
      return false;
    }
  }, [playPcm, stopAudio, showCard, afterAnswer]);

  useEffect(() => {
    r.current.restart = startLive;
  }, [startLive]);

  // Start: the microphone, then Gemini Live (or the classic way).
  useEffect(() => {
    const x = r.current;
    x.closed = false;
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (x.closed) return stream.getTracks().forEach((tr) => tr.stop());
        x.stream = stream;
        const ctx = primed ?? new AudioContext();
        primed = null;
        x.ctx = ctx;
        await ctx.resume().catch(() => {});
        // Still asleep (no tap reached it): the next tap anywhere wakes it.
        if (ctx.state !== "running") setAsleep(true);
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(an);
        x.mic = an;
        const out = ctx.createAnalyser();
        out.fftSize = 1024;
        out.connect(ctx.destination);
        x.out = out;
        if (!(await startLive())) void listen();
      } catch {
        setError(cb.current.t("micDenied"));
      }
    })();
    // Escape closes the full-screen talk (not the small one in the background).
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && !cb.current.minimized && cb.current.onClose();
    // Any tap wakes audio the browser kept asleep.
    const wake = () => {
      const c = x.ctx;
      if (c && c.state !== "running") void c.resume().then(() => setAsleep(c.state !== "running"));
    };
    window.addEventListener("pointerdown", wake, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", wake, true);
      x.closed = true;
      try {
        x.live2?.close();
      } catch {
        /* already closed */
      }
      x.live2 = null;
      if (x.rec?.state === "recording") x.rec.stop();
      x.abort?.abort();
      stopAudio();
      x.stream?.getTracks().forEach((tr) => tr.stop());
      void x.ctx?.close();
    };
  }, [listen, startLive, stopAudio]);

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    r.current.muted = m;
    if (r.current.live2) return setState(m ? "idle" : "listening");
    if (m) {
      if (r.current.rec?.state === "recording") r.current.rec.stop();
    } else if (r.current.state === "idle") void listen();
  };

  /**
   * A tap on the animation: an answer being spoken stops (it listens again);
   * otherwise listening pauses, and the next tap resumes it.
   */
  const tap = () => {
    const x = r.current;
    if (x.state === "speaking" || x.state === "thinking") return hush();
    toggleMute();
  };

  /** A tap on a quiz option: marked at once, and the live voice hears the choice. */
  const pickOption = (i: number) => {
    const x = r.current;
    const quiz = x.shown?.quiz;
    if (!quiz || x.quizPicked) return;
    x.quizPicked = true;
    setQuizPick(i);
    const letter = String.fromCharCode(65 + i);
    try {
      x.live2?.sendClientContent({
        turns: [{ role: "user", parts: [{ text: `I chose: ${letter}) ${quiz.options[i]}` }] }],
        turnComplete: true,
      });
    } catch {
      /* the session is closing */
    }
  };

  const status =
    state === "listening"
      ? t("talkListening")
      : state === "thinking"
        ? t("talkThinking")
        : state === "speaking"
          ? t("talkSpeaking")
          : muted
            ? t("talkPaused")
            : t("talkListening");

  const card = cards[0] && (
    <CardFrame
      key={cardKey(cards[0])}
      v={cards[0]}
      leaving={leaving}
      onClose={() => hideCard()}
      label={t("cardClose")}
      picked={quizPick}
      onPick={pickOption}
    />
  );

  if (minimized)
    return (
      <MiniTalk
        state={state}
        level={level}
        muted={muted}
        hasCard={!!cards[0]}
        labels={{
          restore: t("talkRestore"),
          end: t("talkEnd"),
          mic: muted ? t("micOn") : t("micOff"),
          status,
        }}
        onMic={toggleMute}
        onRestore={() => onRestore?.()}
        onClose={onClose}
      />
    );

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col items-center bg-[#07070b] text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t("voiceTalk")}
    >
      <div className="flex w-full items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
        {onMinimize ? (
          <button
            type="button"
            onClick={onMinimize}
            className="flex h-12 touch-manipulation items-center gap-2 rounded-full bg-white/10 px-4 text-sm text-white/85 hover:bg-white/20"
            aria-label={t("talkMinimize")}
            title={t("talkMinimize")}
          >
            <ChevronDown className="size-5" />
            <span className="max-sm:sr-only">{t("talkMinimize")}</span>
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onClose}
          className="grid size-12 touch-manipulation place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
          aria-label={t("talkEnd")}
        >
          <X className="size-6" />
        </button>
      </div>

      {/* Only the animation: it listens by itself; a tap stops / pauses, the next resumes. */}
      <button
        type="button"
        onClick={tap}
        className={cn(
          "relative w-full max-w-[34rem] flex-1 touch-manipulation transition-opacity duration-300 outline-none",
          muted && "opacity-40",
        )}
        aria-label={status}
        aria-pressed={muted}
      >
        <VoiceOrb state={state} level={level} className="absolute inset-0 h-full w-full" />
      </button>
      <p className="sr-only" aria-live="polite">
        {status}
      </p>

      {/* The browser kept the sound asleep: one tap starts the talk. */}
      {asleep && !limit && (
        <button
          type="button"
          onClick={() => {
            void r.current.ctx?.resume().then(() => setAsleep(false));
          }}
          className="absolute inset-0 z-20 grid place-items-center bg-black/40 backdrop-blur-[2px]"
        >
          <span className="animate-scale-in flex flex-col items-center gap-3 rounded-3xl bg-white/10 px-8 py-6 text-white">
            <Mic className="size-10" />
            <span className="text-base font-semibold">{t("talkTapToStart")}</span>
          </span>
        </button>
      )}

      {card && (
        // One card at a time: a new one takes the old one's place.
        <div className="dark absolute top-20 right-4 z-10 hidden w-96 max-w-[40vw] lg:block">
          {card}
        </div>
      )}
      <div className="flex w-full max-w-xl flex-col items-center gap-3 px-6 pb-[max(2rem,env(safe-area-inset-bottom))] text-center">
        {card && (
          <div className="max-h-[45vh] w-full overflow-y-auto text-left lg:hidden">{card}</div>
        )}
        {actionCards && (
          <div className="animate-scale-in flex max-h-[45vh] w-full flex-col gap-2 overflow-y-auto text-left">
            {actionCards}
            <p className="text-xs text-white/60">{t("sayYesNo")}</p>
          </div>
        )}
        {limit && (
          <div
            role="alert"
            className="animate-scale-in w-full rounded-2xl border border-amber-300/30 bg-amber-400/10 p-4 text-left"
          >
            <p className="font-semibold text-amber-200">{t("talkLimitTitle")}</p>
            <p className="mt-1 text-sm text-white/85">{limit}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black"
            >
              {t("talkToChat")}
            </button>
          </div>
        )}
        {error && !limit && <p className="text-sm text-red-300">{error}</p>}
        {/* The microphone: on = it hears you and answers; off = your voice does not reach it. */}
        {!limit && (
          <button
            type="button"
            onClick={toggleMute}
            className={cn(
              "mt-1 grid size-16 touch-manipulation place-items-center rounded-full transition-colors",
              muted ? "bg-white text-black" : "bg-white/12 text-white hover:bg-white/20",
            )}
            aria-label={muted ? t("micOn") : t("micOff")}
            aria-pressed={!muted}
          >
            {muted ? <MicOff className="size-7" /> : <Mic className="size-7" />}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The talk in the background: a small player at the bottom of every page (the
 * talk goes on), with the microphone, a way back to the full screen and close.
 * Its grip drags it anywhere, like the media player.
 */
function MiniTalk({
  state,
  level,
  muted,
  hasCard,
  labels,
  onMic,
  onRestore,
  onClose,
}: {
  state: OrbState;
  level: () => number;
  muted: boolean;
  hasCard: boolean;
  labels: { restore: string; end: string; mic: string; status: string };
  onMic: () => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    const r0 = el.getBoundingClientRect();
    const dx = e.clientX - r0.left;
    const dy = e.clientY - r0.top;
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      moved = true;
      setPos({
        x: Math.max(8, Math.min(ev.clientX - dx, window.innerWidth - r0.width - 8)),
        y: Math.max(8, Math.min(ev.clientY - dy, window.innerHeight - r0.height - 8)),
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      // A tap (no drag) on the orb opens the full screen again.
      if (!moved) onRestore();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return (
    <div
      ref={box}
      role="region"
      aria-label={labels.status}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
      className={cn(
        "animate-scale-in fixed z-50 flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0b0b12]/95 p-1.5 pr-2 text-white shadow-2xl backdrop-blur-xl",
        // Centred with margins (not a translate: the entrance animation uses transform).
        !pos && "inset-x-0 bottom-[calc(var(--bottom-nav,0px)+0.75rem)] mx-auto w-fit",
      )}
    >
      <button
        type="button"
        onPointerDown={drag}
        className="relative size-12 shrink-0 cursor-grab touch-none rounded-full active:cursor-grabbing"
        aria-label={labels.restore}
        title={labels.restore}
      >
        <VoiceOrb state={state} level={level} className={cn("size-full", muted && "opacity-40")} />
        {hasCard && (
          <span className="absolute top-0.5 right-0.5 size-2.5 rounded-full bg-amber-400 ring-2 ring-[#0b0b12]" />
        )}
      </button>
      <button
        type="button"
        onClick={onMic}
        className={cn(
          "grid size-10 touch-manipulation place-items-center rounded-full transition-colors",
          muted ? "bg-white text-black" : "bg-white/12 hover:bg-white/20",
        )}
        aria-label={labels.mic}
        aria-pressed={!muted}
      >
        {muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
      </button>
      <button
        type="button"
        onClick={onRestore}
        className="grid size-10 touch-manipulation place-items-center rounded-full bg-white/12 hover:bg-white/20"
        aria-label={labels.restore}
        title={labels.restore}
      >
        <Maximize2 className="size-4" />
      </button>
      <button
        type="button"
        onClick={onClose}
        className="grid size-10 touch-manipulation place-items-center rounded-full bg-red-500/90 hover:bg-red-500"
        aria-label={labels.end}
        title={labels.end}
      >
        <X className="size-5" />
      </button>
    </div>
  );
}
