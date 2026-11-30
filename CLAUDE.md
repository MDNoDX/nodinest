# Röznoma (repo: NodiNest) — working notes for Claude Code

Röznoma: bilingual (uz/ru/en) personal knowledge library + learning journal (books, videos, notes,
quotes, plans, goals, Gemini assistant that only _proposes_ changes). Renamed from NodiNote on
2026-11-01; repo, DB schema `nodinest`, cookies `nn_*`, bot @nodinest_bot keep the old name on purpose.
Also read `AGENTS.md`: **Next.js 16** — check `node_modules/next/dist/docs/` before using unfamiliar
APIs (`proxy.ts` replaced `middleware.ts`, async `params`).

The full, unabridged notes are in `docs/claude/CLAUDE_FULL.md` (see "Details" at the bottom).

## Stack

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind 4 · Radix · Drizzle + Postgres
(Neon, Frankfurt) with RLS · Better Auth (Google) · Gemini (`@google/genai`) · Vercel Blob · next-intl.
Hosting: Vercel Pro (team `mdnodx`, project `nodinest`, fra1) at https://roznoma.app.

## Commands

- `npm run dev` (port 3000; this machine uses 3100 via `.claude/launch.json`: `nodinest-dev`,
  `nodinest-dev-ai`, `nodinest-prod`)
- `npm run typecheck && npm run lint && npm test` · `npm run test:unit|test:integration|test:e2e`
- `npm run db:generate` then `npm run db:migrate` (drizzle-kit `generate` is interactive when it
  suspects a rename — split such schema changes into two steps) · `npm run db:seed`
- `npm run admin:grant -- <email> [--revoke]` · `npx tsx scripts/i18n/uz-cyrl.ts` (after editing uz.json)
- Deploy: push to `main` → Vercel builds; `vercel.json` runs `npm run db:migrate` in production
  builds (failed migration stops the deploy) and holds the crons (`/api/cron/reminders` every
  minute, `/api/cron/daily` 04:00 UTC). maxDuration up to 300 works.
- Vercel CLI for this account: `vercel --global-config ~/.config/vercel-mdnodx` (the default CLI
  login is someone else's — never use it). Env: `vercel env ls|add` with that config.
- Local: Postgres.app 127.0.0.1:5432 (user `mdnodx`), DBs `nodinest`, `nodinest_test`,
  `nodinest_e2e`. Neon is Postgres 18: dump with `/opt/homebrew/opt/libpq/bin`.

## Directory map

```
src/app/            routes: (auth)/login, (app)/* signed-in shell, api/* handlers
src/app/actions/    server actions — thin: validate ids, call src/server/*, revalidate (use run())
src/server/         domain services; ALL DB access lives here (ai/* = Gemini, tools, live, voice)
src/db/             schema.ts (Drizzle), client.ts (createDb, withUser), index.ts (app db)
src/lib/            pure helpers (validation, normalize, dates, writeup-doc, srs, net/*)
src/components/     ui/ primitives, layout/, feature folders
src/i18n + messages/  next-intl: uz (default) | ru | en
src/content/        guide.ts, legal.ts (uz + en)
drizzle/            SQL migrations; 0001_search_rls.sql is hand-written (FTS, trigram, RLS)
tests/              unit/, integration/ (real Postgres), e2e/ (Playwright)
apps/               mobile (Capacitor), windows (Electron), mac (Swift); see apps/README.md
scripts/            assets/, db/, i18n/, ops/;  docs/README.md = map of the repo
```

## Architecture rules (bug / data / security preventing)

- **Every user-scoped query goes through `withUser(db, ctx, fn)`** (sets `app.user_id`, `app.role`,
  role `nodinest_app` → RLS) **and** filters by owner in SQL. Plain `db` (table owner) only for auth,
  rate limits, caches, settings, audit and already-authorised admin operations.
- Roles come from the DB (`getCurrentUser`), never the client. Superadmin acts as a normal user until
  the admin switch (httpOnly cookie `nn_admin_mode`): `user.role` = effective role,
  `user.isSuperadmin` / `ctx.superadminAccount` = the account. AI limits use the account flag.
- Catalog writes: anyone creates entries (owner = `created_by`); edits apply directly when
  `canEditCatalog` (admin mode or creator), else become suggestions. RLS mirrors this (0007).
  Approval re-validates, re-checks duplicates, audits.
- All writes validate with zod in `src/lib/validation.ts` (forms, AI, approval share it).
- AI tools: `TOOLS` registry (`server/ai/tools.ts`, `tools/`). EVERY write tool is `mode: "confirm"`
  (an `ai_actions` proposal card, runs only after user confirms; cards may pass only whitelisted
  choices `useExistingId` / `createNew`). Only `index_book_text` runs without a card. Never add a
  tool that runs SQL/shell or bypasses `submitPerson/submitResource`.
- Never invent data (dates, ISBNs, quotes): unknown → NULL. Dates are flexible EDTF-subset text
  (`lib/dates.ts` + DB CHECK). Reading dates carry a precision column (`lib/reading-date.ts`).
- Taqriz = one Tiptap JSON doc per (user, resource) in `writeups`; ALWAYS store via `sanitizeDoc`.
- Text-search normalisation exists twice and must match: SQL `nodinest.nn_norm()` and TS `normalizeText()`.
- Privacy: never expose others' notes, files or book text; write-ups/audiobooks only when the owner
  set `is_public` (private default); private profiles visible only to accepted followers.
  DMs (`server/dm.ts`): RLS lets only the two members read — no superadmin bypass.
- Guests: public pages use `pageContextOrGuest()` / `apiUserOrGuest()` / `runOpen()` with `GUEST`;
  every other page uses `pageContext()` and redirects to /login. Pages use
  `export const dynamic = "force-dynamic"`; `cacheComponents` is OFF on purpose.
- Raw Better Auth endpoints for password reset are off in production (`disabledPaths`).
  Legal pages (`src/content/legal.ts`) must stay true when adding services/cookies/data and must
  forbid pirated PDFs. New features get a `/guide` entry (`src/content/guide.ts`).
- Delete account (`server/account.ts`): DB cascade + Blob files; never the superadmin.
- Telegram: webhook `/api/telegram/webhook` (secret derived from token); admin-only buttons for channel
  admins only. Telegram file store is READ-ONLY (`TG_MOVE_BIG_FILES=1` re-enables moving); parts are
  AES-256-GCM with `TG_FILES_KEY` — **losing that key loses the files**.
- Premium/Stars: payments verified on `pre_checkout_query` + `successful_payment`, one `payments` row
  per charge id; limits enforced by `gate()` / `limitsFor()`.
- Minute cron must not wake Neon: `/api/cron/reminders` reads cached moments (`remind-schedule.ts`,
  call `remindPlansChanged()` after plan/time/bot/timezone changes); only a due moment hits the DB.
- Offline/PWA: `public/sw.js` — bump `VERSION` when rules change; NEVER delete `nn-books` /
  `nn-audiobook` caches on activate; caches and `nn:*` localStorage wiped on sign-out. Bump
  `AUDIO_VERSION` (audiobook-app.tsx) when the audio pipeline changes.
- Android release key lives in `~/Library/Application Support/Roznoma/android/` — back it up;
  updates need the same key. Desktop/Android downloads: bump `APPS` in `lib/app-versions.ts`.

## Conventions

- Uzbek in the **2026 Latin alphabet** (Ö Ğ Ş Ç, not Oʻ Gʻ Sh Ch); fix with
  `npx tsx scripts/i18n/uz-latin.ts messages/uz.json`. Uz Cyrillic is GENERATED
  (`scripts/i18n/uz-cyrl.ts`). New UI strings go in `uz.json`, `ru.json` AND `en.json` (test
  enforces parity); `node scripts/i18n/check-i18n-keys.mjs` finds missing keys. New notification
  kinds need `PREF_OF` and `notifications.kind.*` in all locales.
- Client components cannot receive functions from server components (pass preformatted strings).
  Shared form defaults live in `*-value.ts`.
- Actions calling `revalidatePath` already return the new page: never add `router.refresh()` after
  them (`exec(..., { refresh: false })`).
- Dates people pick: `ui/date-picker.tsx`, never `<input type="date">`. Dialogs: `ask()` / `tell()`
  from `components/ui/ask.tsx` or `ConfirmButton`, never `confirm()` / `alert()`. Radix popovers
  animate with `data-[state=open]:animate-*` only.
- Plan icons: always render via `PlanIcon` / `iconSrc()`. Fixed-bottom UI sits above `var(--bottom-nav)`.
- Gemini: `generate(..., { patient: true })` waits out per-minute 429s; global AI pause only for daily
  quota. gemini-flash-lite rejects `thinkingBudget: 0` (use ≥ 512). Free quotas are per model
  (`GEMINI_FALLBACK_MODELS`).

## Do NOT

- DB URL: prefer `EU_DATABASE_URL[_UNPOOLED]` (Neon fra); `DATABASE_URL` is a stale Netlify-era copy.
- Do not open/print `.env*` files or secret values (`.env.local`, `.env.netlify` are local masters).
- Do not add prayer times/location to plans (removed on purpose).
- Do not use a `.group:hover` wider than `a.group:hover .cover-book` for covers; never crop covers.
- Do not send chat messages through server actions (they queue) — use the polling API.
- Do not commit secrets, keystores, or `.blobs/` contents.

## Details (read `docs/claude/CLAUDE_FULL.md` only when the task touches these)

Headings there: Layout · Rules that keep the app correct and safe · Installed apps · Rendering
model · Commands · Local environment · Mac app. Topics inside "Rules" (find by keyword):
media dock & shortcuts · taqriz AI panel / find / bubble menu · full transcripts & konspekt ·
resume points · study cards (SM-2, deep, jobs) · Gemini Live + classic live talk + hedging/cooldowns ·
plan icons · goals & plans optimistic UI · offline mode & outbox · reader (page turn, prefs, PDF
running phrases, picture pages) · audiobook (analysis, TTS, pacing, progress) · book structure &
chapters · covers (3D hardcover, vinyl, `findCover`) · sign-in & password reset · legal/analytics ·
Telegram bot, Stars, file store · profiles/social/media feed/posts/comments · Chatlar (DM, voice,
reactions, message menu, outbox) · notifications & Web Push · reminders cron · premium/ads ·
phone layout & navigation · top search · export with media · onboarding/tour · resource form order ·
resource types & media_details · i18n details · Android/desktop release steps · Mac app internals ·
hosting history (Netlify → Vercel), Blob storage layout, Neon dumps.
