/**
 * The live talk on Gemini Live: the browser talks to Google over one WebSocket
 * (speech in, speech out, Google's own end-of-speech detection), so the first
 * sound comes in about half a second instead of a recording → reply → voice
 * chain. The server only hands out a one-use, short-lived token whose model
 * and instructions are LOCKED (the browser cannot change who it talks to or
 * what it was told), and keeps the conversation: each finished turn is saved
 * like any other assistant message. Cards (show_card) are drawn by the
 * browser through `liveCard`. Nothing here changes the user's data; asking for
 * a change gets "say it in the chat", where cards are confirmed.
 */
import "server-only";
import { Behavior, GoogleGenAI, Modality } from "@google/genai";
import { and, desc, eq } from "drizzle-orm";
import { db, withUser, type AppContext } from "@/db";
import { aiConversations, aiMessages } from "@/db/schema";
import { aiLanguage, asLocale } from "@/i18n/config";
import { AppError } from "@/lib/errors";
import { getAiSettings } from "../settings";
import { hitRateLimit } from "../rate-limit";
import { limitsFor } from "../premium";
import { knownContext, persona } from "./assistant";
import { generate, isAiConfigured } from "./gemini";
import { runTool, TOOLS, toolsForGemini } from "./tools";
import { voiceGate } from "./voice";

/**
 * Fastest first (measured from Tashkent, 2026-11-22): ~0.6 s from a typed question
 * to the first sound, ~1.3 s from the end of speech (Google waits for the pause).
 */
export const LIVE_MODELS = [
  "gemini-3.1-flash-live-preview",
  "gemini-3.8-live",
  "gemini-2.5-flash-native-audio-latest",
];
/** One voice for everyone (the owner asked, 2026-11-29): calm and male. */
const VOICES = { female: "Charon", male: "Charon" } as const;
const LANG: Record<string, string> = { uz: "uz-UZ", ru: "ru-RU", en: "en-US" };

const LIVE_RULES = `

THIS IS A LIVE VOICE CONVERSATION (like a phone call)
- Answer at once. Open with a short first sentence so your voice starts immediately. No greeting, no filler.
- Simple question: one or two clear sentences. When something needs explaining, explain it properly in flowing spoken sentences, up to about a minute.
- Spoken words only: no lists, headings, emojis, links or symbols; numbers and abbreviations as they are said.
- What you know about the person (their library, progress, notes, goals) is in the profile above: use it directly.
- To SHOW something (steps of a process, a timeline, a comparison, numbers, a summary, a quiz question) call show_card FIRST, at the very start of the answer, then speak (the card appears while you talk); one card per answer is enough. Say each thing once: never repeat the question or the answer. A quiz / question-and-answer round: EVERY question goes on the screen with show_card (quiz: the question, 3-4 options, the right index), then you read it out.
- In a quiz the person answers by voice or by tapping an option (you then get "I chose: …"). Judge the answer at once in one short sentence (right / wrong + the right answer), then go on with the next question and its card. Judge only an answer the person actually gave; "next question" is not an answer (then say the right answer briefly and go on).
- Never say "look at the screen" (or "ekranga qarang", "ekranda") unless you call show_card in that same answer. A new card replaces the old one on the screen: whenever you move on (another example, the next step, the next question, a new topic), call show_card again with the new card.
- In this voice mode you cannot change their data (add, edit, delete, plan). If they ask for that, say in one sentence that you will do it when they write it in the chat, where they can confirm it.
- If the words sound garbled, take the likely meaning or ask briefly.`;

async function history(ctx: AppContext, conversationId: string | null) {
  if (!conversationId) return "";
  const rows = await withUser(db, ctx, (tx) =>
    tx
      .select({ role: aiMessages.role, content: aiMessages.content })
      .from(aiMessages)
      .where(and(eq(aiMessages.conversationId, conversationId), eq(aiMessages.userId, ctx.userId)))
      .orderBy(desc(aiMessages.createdAt))
      .limit(12),
  );
  if (!rows.length) return "";
  const lines = rows
    .reverse()
    .map((r) => `${r.role === "user" ? "User" : "You"}: ${String(r.content).slice(0, 600)}`);
  return `\n\nTHIS CONVERSATION SO FAR\n${lines.join("\n")}`;
}

/** May this person use the AI now (switch, pause, daily limit)? Throws like runAssistant. */
async function aiAllowed(ctx: AppContext) {
  if (!isAiConfigured()) throw new AppError("AI_UNAVAILABLE", "not_configured");
  const settings = await getAiSettings(db);
  if (!settings.enabled) throw new AppError("AI_UNAVAILABLE", "disabled");
  if (ctx.superadminAccount) return;
  const plan = await limitsFor(ctx);
  const daily = await hitRateLimit(db, `ai:${ctx.userId}`, plan.aiDaily, 86_400);
  if (!daily.allowed)
    throw new AppError("RATE_LIMITED", undefined, {
      resetAt: daily.resetAt.toISOString(),
      premium: plan.premium,
    });
}

/** A one-use token for one live session, its model and instructions locked in. */
export async function liveSession(
  ctx: AppContext,
  input: {
    conversationId: string | null;
    locale: string;
    timeZone: string;
    voice: "female" | "male";
  },
) {
  await voiceGate(ctx);
  await aiAllowed(ctx);
  const [[context, profile, memory], earlier] = await Promise.all([
    knownContext(ctx, true),
    history(ctx, input.conversationId),
  ]);
  const loc = asLocale(input.locale);
  const lang = loc === "uz-Cyrl" ? "uz" : loc;
  const now = new Intl.DateTimeFormat("en-CA", {
    timeZone: input.timeZone,
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(new Date());
  const systemInstruction =
    persona(!!ctx.superadminAccount, profile, memory) +
    `\n\nNow: ${now} (${input.timeZone}). Speak ${aiLanguage(loc)} unless the user speaks another language; then switch at once. Uzbek is spoken naturally in Latin script.\n\nWHAT YOU KNOW\n${context}` +
    earlier +
    LIVE_RULES;
  const config = {
    responseModalities: [Modality.AUDIO],
    systemInstruction,
    speechConfig: {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[input.voice] } },
      ...(LANG[lang] ? { languageCode: LANG[lang] } : {}),
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    // NON_BLOCKING: the voice goes on while the card is drawn, and the card's
    // answer (sent SILENT by the page) never makes it speak the same words again.
    tools: [
      {
        functionDeclarations: toolsForGemini(["show_card"]).map((f) => ({
          ...f,
          behavior: Behavior.NON_BLOCKING,
        })),
      },
    ],
    // A long talk keeps going: the oldest turns are summarised away instead of
    // the session ending at Google's limit.
    contextWindowCompression: { slidingWindow: {} },
  };
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!,
    httpOptions: { apiVersion: "v1alpha" },
  });
  const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
  let lastErr: unknown = null;
  for (const model of LIVE_MODELS) {
    try {
      const token = await ai.authTokens.create({
        config: {
          uses: 1,
          // The session must start within 2 minutes and may last up to 30.
          newSessionExpireTime: minutes(2),
          expireTime: minutes(30),
          liveConnectConstraints: { model, config },
          httpOptions: { apiVersion: "v1alpha" },
        },
      });
      if (token.name) return { token: token.name, model, models: LIVE_MODELS };
    } catch (err) {
      lastErr = err;
    }
  }
  console.error(
    "[nodinest] live token failed:",
    lastErr instanceof Error ? lastErr.message : lastErr,
  );
  throw new AppError("AI_UNAVAILABLE", "live");
}

/** One finished live turn, kept in the conversation (a new one is made for the first turn). */
export async function saveLiveTurn(
  ctx: AppContext,
  input: { conversationId: string | null; heard: string; reply: string },
) {
  const heard = input.heard.trim().slice(0, 4000);
  const reply = input.reply.trim().slice(0, 8000);
  if (!heard && !reply) return { conversationId: input.conversationId };
  // Turns after the first count like the classic talk's (the free plan's few a day).
  await voiceGate(ctx);
  return withUser(db, ctx, async (tx) => {
    let id = input.conversationId;
    if (id) {
      const [c] = await tx
        .select({ id: aiConversations.id })
        .from(aiConversations)
        .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, ctx.userId)));
      if (!c) id = null;
    }
    if (!id) {
      const [c] = await tx
        .insert(aiConversations)
        .values({ userId: ctx.userId, title: (heard || reply).slice(0, 80) })
        .returning({ id: aiConversations.id });
      id = c.id;
    }
    const at = Date.now();
    if (heard)
      await tx.insert(aiMessages).values({
        conversationId: id,
        userId: ctx.userId,
        role: "user",
        content: heard,
        createdAt: new Date(at),
      });
    if (reply)
      await tx.insert(aiMessages).values({
        conversationId: id,
        userId: ctx.userId,
        role: "model",
        content: reply,
        toolTrace: { live: true },
        createdAt: new Date(at + 1),
      });
    await tx
      .update(aiConversations)
      .set({ updatedAt: new Date() })
      .where(eq(aiConversations.id, id));
    return { conversationId: id };
  });
}

/** A show_card call from the live model, turned into the card the screen draws. */
export async function liveCard(ctx: AppContext, args: unknown, locale: string, timeZone: string) {
  const r = (await runTool("show_card", args, ctx, {
    timeZone,
    locale,
  } as Parameters<typeof runTool>[3])) as { card: unknown };
  return r.card;
}

/**
 * The live voice said "look at the screen" (or asked a quiz question) but drew
 * nothing: the card is made from what was just heard and said. Null when a
 * card would not help.
 */
export async function liveCardFromText(
  ctx: AppContext,
  input: { heard: string; reply: string; shown?: string },
  locale: string,
  timeZone: string,
) {
  await hitRateLimit(db, `livecard:${ctx.userId}`, 30, 600).then((r) => {
    if (!r.allowed) throw new AppError("RATE_LIMITED");
  });
  const res = await generate(
    [
      {
        role: "user",
        parts: [
          {
            text: `The person said: ${input.heard.slice(0, 1500)}\n\nThe voice assistant answered (spoken): ${input.reply.slice(0, 3000)}${
              input.shown ? `\n\nON THE SCREEN NOW (the previous card): ${input.shown}` : ""
            }`,
          },
        ],
      },
    ],
    {
      systemInstruction: [
        "The spoken answer above promised something on the screen (or asked a quiz question, or gave another example) but nothing new was drawn. Make that card now, exactly matching what was said.",
        "When a previous card is on the screen, make the NEW card this answer is about (the next question, the other example, the detail asked for): never the same card again. If the answer only repeats what is on the screen, return an empty title.",
        "A quiz question that was asked → 'quiz' with that question, 3–4 short options (the right one among them) and 'answer' = its index. Steps → 'steps'; dates → 'timeline'; two things → 'compare'; numbers → 'chart'; otherwise 'points' (up to 6 short points).",
        "Use only what the answer says (and well-known facts it relies on). Short title. Write in " +
          aiLanguage(asLocale(locale)) +
          ". If no card would help, return an empty title.",
      ].join("\n"),
      temperature: 0.2,
      responseMimeType: "application/json",
      responseJsonSchema: TOOLS.show_card.parameters,
      thinkingConfig: { thinkingBudget: 512 },
    },
    { timeoutMs: 20_000 },
  );
  let args: unknown;
  try {
    args = JSON.parse(res.text ?? "{}");
  } catch {
    return null;
  }
  const ok = TOOLS.show_card.args.safeParse(args);
  if (!ok.success) return null;
  return liveCard(ctx, ok.data, locale, timeZone);
}
