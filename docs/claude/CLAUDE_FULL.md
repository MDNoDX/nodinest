# Röznoma (repo: NodiNest) — working notes for Claude Code

The product is **Röznoma** (renamed from NodiNote on 2026-11-01). Repo, database schema `nodinest`,
cookies `nn_*` and the bot @nodinest_bot keep the old name on purpose.

Read `AGENTS.md` too: this is **Next.js 16**; check `node_modules/next/dist/docs/` before
using unfamiliar APIs (e.g. `proxy.ts` replaced `middleware.ts`, async `params`).

## Layout

```
src/
  app/                 routes. (auth)/login, (app)/* = signed-in shell, api/* = route handlers
  app/actions/         server actions — thin: validate ids, call src/server/*, revalidate
  server/              domain services (catalog, publishers, suggestions, records, writeups,
                       booktext, notes, goals, stats, search, lookup, admin, storage, url-import, ai/*).
                       All DB access lives here.
  db/                  schema.ts (Drizzle), client.ts (createDb, withUser), index.ts (app db)
  lib/                 pure helpers (validation, normalize, durations, dates, writeup-doc, hues, net/*)
  components/          ui/ primitives, layout/, feature folders
  i18n/ + messages/    next-intl: uz (default) | ru | en, cookie else browser language. Keys in ALL 3 files.
drizzle/               SQL migrations. 0001_search_rls.sql is hand-written (FTS, trigram, RLS).
tests/                 unit/, integration/ (real Postgres), e2e/ (Playwright)
```

## Rules that keep the app correct and safe

- **Every user-scoped query goes through `withUser(db, ctx, fn)`** (sets `app.user_id`,
  `app.role`, switches to role `nodinest_app` → RLS active) **and** filters by owner in SQL.
  The plain `db` (table owner) is only for auth, rate limits, caches, settings, audit and
  already-authorised admin operations.
- Roles come from the DB (`getCurrentUser`), never from the client. The superadmin acts as a
  normal user until the "Admin" switch (httpOnly cookie `nn_admin_mode`) is on: `user.role`
  is the _effective_ role, `user.isSuperadmin` / `ctx.superadminAccount` the account. AI
  limits always use the account flag (unlimited for the superadmin). Server actions use
  `run()` (src/app/actions/_run.ts) which authenticates and maps errors to `ActionResult`.
- Catalog writes: anyone may create entries (they own them via `created_by`). Edits apply
  directly when `canEditCatalog` (admin mode or creator), otherwise they become suggestions.
  RLS mirrors this (drizzle/0007). Approval re-validates + re-checks duplicates and audits.
- All writes validate with zod schemas in `src/lib/validation.ts` (shared by forms, AI, approval).
- AI tools live in the `TOOLS` registry in `server/ai/tools.ts` (split by area under
  `server/ai/tools/`: read, catalog, personal, destructive + helpers). Read tools run at once; EVERY
  write tool is `mode: "confirm"`: it becomes an `ai_actions` proposal card (optional `preview`,
  e.g. duplicates for add_resource) and runs only after the user confirms in the chat (single or
  "confirm all", in creation order). Cards may pass only whitelisted choices (`useExistingId`,
  `createNew`). Only `index_book_text` runs without a card. Never add a tool that runs
  SQL/shell or bypasses `submitPerson/submitResource`.
- Duplicates: `server/merge.ts` (`mergeResources` moves the user's record/notes/taqriz/collection
  places to the kept entry, archives the rest; `findLibraryDuplicates` → /library/duplicates).
- AI attachments and voice notes: files with purpose `media` (images, PDFs, audio ≤ 30 MB),
  passed to Gemini inline by `server/ai/media.ts`; `transcribeAudio` turns speech into text.
- Never invent data (dates, ISBNs, quotes). Unknown → NULL. Dates are flexible text (EDTF subset,
  `lib/dates.ts` + DB CHECK): `YYYY[-MM[-DD]]`, approx `1150~`, range/century `1101/1200`.
- Reading start/finish (`learning_records.started_at/completed_at`) carry a precision column
  (year | month | day | time, NULL = time); partial dates are stored as noon UTC. Wire format and
  helpers: `lib/reading-date.ts`. Stats that need days (fastest reads) use only day/time precision.
- Media dock speed: a tap steps up (files to 3x; YouTube's embed caps at 2x — its available rates end
  there, checked), holding opens every speed. Size: bigger / smaller and full screen beside close,
  side edges drag any width (`dock-prefs` `width`). "Watch" on a resource (`media/watch-button.tsx`)
  plays in the dock; the small button beside it opens YouTube.
- Media dock (`components/media/media-dock.tsx`, mounted in AppShell): YouTube (postMessage API,
  no external script) or audio/video files keep playing across pages. Alt+K/J/L/T shortcuts;
  Alt+T sends `nn:media-stamp`, which the taqriz editor inserts at the cursor. Shortcuts are
  user-changeable (`lib/shortcuts.ts`, per device). With nothing playing, play/pause goes to the
  Mac app bridge (`webkit.messageHandlers.nodinest`, main frame + our origin only) → system key.
- Taqriz AI panel (`components/taqriz/ai-panel.tsx`, `server/ai/study.ts`): explain the selection
  (book text + facts, no web search on the free tier) and "listen & write": YouTube segments go to
  Gemini as URL + offsets; same-origin files are recorded from the dock via Web Audio.
- Full transcripts (`server/ai/transcripts.ts`, table `transcripts`, export
  `/api/export/transcript/[id]`): study pass (brief: language, speakers, glossary, outline) →
  90 s transcript / 300 s konspekt segments → finish (konspekt merge). Gemini blocks verbatim
  text matching published captions (finishReason RECITATION): halve, then smooth, then a gap
  marker. gemini-flash-lite rejects `thinkingBudget: 0` — use ≥ 512.
- Resume points (`server/resume.ts`, table `resume_points`, POST `/api/resume` keepalive): media
  second (from the dock) + taqriz cursor (text anchor `b:`/`a:`); sign-in lands on `/resume`.
- Study cards (`server/study-cards.ts`, table `study_cards`, page `/review`, AI tools
  make_study_cards / improve_study_cards / list_study_decks): questions from the user's notes,
  quotes, transcripts, taqriz and book text; SM-2 scheduling in `lib/srs.ts` (pure, shared).
- Publishers & channels: `publishers.kind` (publisher | channel | podcast | website |
  organization); a media item's `channel` text auto-links via `media_details.publisher_id`.
- Messages to the admin: `server/feedback.ts` (table `feedback`), Takliflar → "Adminga yozish";
  the superadmin account sees the inbox even outside admin mode.
- First-visit guide: `components/onboarding/tour.tsx` (targets `data-tour="…"`; key
  `nodinest-tour-v1`, replay from Settings). E2E marks it seen in `tests/e2e/helpers.ts`.
- Taqriz AI panel answers stream from `POST /api/ai/stream` (`generateStream` in gemini.ts).
- `generateLive` asks the same model again when it is silent for `HEDGE_MS` (2.2 s) and the next model
  after twice that; the first to speak wins. Spoken turns use `thinkingLevel: LOW` (`fitThinking`
  turns it into a budget for 2.x models). Spent models are remembered across instances in ai_cache
  (`cooldown:<model>`, `loadCooldowns` / `rest`); `speechLeft()` lets the live talk skip speech at once
  when every speech model is spent today. The voice is chosen at the start of a turn (`talkVoice` reads
  the language later). The live talk
  with Gemini's voice speaks the first sentences at once and the rest in a second request; Uzbek goes
  to every voice through `sayable()` (x → kh, 2026 letters → common Latin). `show_card` can play
  steps / timeline / compare; cards reach the live talk as `visual` events while it speaks.
- Plan icons (`lib/plan-icons.ts`, `server/plan-icons.ts`, Admin → Icons): the picker starts with
  study, workout, writing, reading, prayer, dhikr. The superadmin can replace any of our pictures,
  add new ones (Iconify search, a PNG / SVG / WebP / JPG file, or a link via `safeFetch`), give
  words that pick an icon from a title, and drag the order. Index in app_settings `plan_icons`
  (`PlanIconsCfg`, cached 30 s, passed to the client by `PlanIconsProvider` in (app)/layout);
  each picture is its own row `plan_icon:<id>` (clean SVG or 192 px WebP), a new id per change,
  served immutable by `/api/plan-icons/[id]`. Always render with `PlanIcon` / `iconSrc()`.
- Dates people pick go through `ui/date-picker.tsx` (our words, Monday first, quick choices,
  month/year view, keys), never `<input type="date">` (the browser's "mm/dd/yyyy", "Clear").
- Goals (`goals-view.tsx`): edit (window, steps renamed / removed / reordered by `updateGoal`, ticks
  kept) and delete (asks first) sit on the card, shown on hover or after a tap on its head.
- Adding / changing plans and goals shows at once (a faded `tmp-` row until the server answers;
  a failure puts things back). Actions that call `revalidatePath` already bring the new page in
  their answer: never add `router.refresh()` after them (`exec(..., { refresh: false })`).
- Plans have no prayer times or location (removed on purpose: a wrong time is worse than none).
  The Hijri date is Umm al-Qura + `hijri_offset` (app_settings; the owner's ± on the day card).
- Live talk lives above the pages (`assistant/live-talk-host.tsx`, `LiveTalkProvider` in AppShell): the
  chat calls `start()` inside the tap (`primeLiveAudio()` — Safari keeps a later AudioContext asleep) and
  `attach()`es its onTurn / proposal cards; "Background" turns it into `MiniTalk` (draggable pill above
  the bottom bar) that keeps talking across pages. show_card is NON_BLOCKING and answered SILENT (else
  the model reads the question twice); `tidyCardArgs` trims cards instead of refusing them; a turn that
  speaks of the screen without a card gets one from `/api/ai/live/card {fromText}` (`lib/live-card.ts`
  `wantsCard`); quiz options are marked by a tap (sent as "I chose: …") or the spoken answer
  (`matchOption`); one card at a time, it fades when the talk moves on; a quota close shows a big notice.
- Live talk runs on **Gemini Live** first (`server/ai/live.ts`, `POST /api/ai/live` → a one-use ephemeral
  token, model + system instruction + voice LOCKED in `liveConnectConstraints`; models `LIVE_MODELS`,
  gemini-3.1-flash-live-preview first). The browser (`assistant/voice-talk.tsx` `startLive`) streams the mic
  as 16 kHz PCM (`public/live-mic.js` AudioWorklet) over the SDK's WebSocket and plays the 24 kHz answer;
  Google detects the end of speech and barge-in (`interrupted`). Turns are saved by `/api/ai/live/turn`,
  show_card calls drawn via `/api/ai/live/card` (tool answered at once so the voice goes on). No data
  changes in live mode (it says "write it in the chat"). CSP connect-src allows
  wss/https generativelanguage.googleapis.com. If Live cannot start (or closes), the classic pipeline runs:
- Classic live talk (`server/ai/voice.ts`, NDJSON from `/api/ai/voice`): transcription and the reply run in
  parallel on the recording; Gemini streams PCM once per turn (ElevenLabs removed 2026-11-21)
  (few daily requests). Speaking over the answer stops it (`watchBarge`).
- Offline: main pages are warmed into the worker's cache (`pwa.tsx`, sw.js "warm"); plan ticks, the
  day page, reading progress and new / changed notes and quotes (note form, reader selection: a `tmp-`
  mark until sent) queue in `lib/outbox.ts` (`queueNote`, `isOffline`) and go out on reconnect, on
  return to the front and every 30 s (`layout/outbox-sync.tsx`, one flush at a time; a job the server
  refuses for good — `permanent()` — is dropped, not retried forever). The offline strip shows how many
  wait. Offline mode is ON BY ITSELF for everyone (`offlineOn()`: apps always, browsers unless they ask to
save data; off only by the person's choice). /review works offline from cards kept on the device
(`keepDueCards`, refreshed by each offline sync) and grades wait as `review` jobs. Chat text / GIF messages
wait in `nn:chat-outbox` (a reload keeps them) and go again on reconnect. A server action that fails
offline says "no internet" (`errors.OFFLINE` in use-action). The book editor
  has its own drafts. AI needs the network. The Mac app's WKWebView has service workers too.
- Reader (`components/reader/reader-app.tsx`): one page at a time, never two; it fills the width up
  to the side panel, the text is the same size on every page (`prefs.size` × zoom), a long page scrolls;
  full screen covers everything. Blocks in `book_pages.formatted` come from
  `server/book-format.ts` (after upload, while reading, and a little with each reminders cron); `d`
  blocks carry the speaker `s` and show in that person's colour. What a PDF repeats on its pages is
  found as a phrase, not a line (`runningPhrases` in lib/book-blocks, kept in `structure.running`):
  site names go everywhere, a title stays only on pages 1-2; audio uses `stripSites`, which keeps a
  title the story itself says. `blocksFromParas` splits speech without AI. Scanned books show the PDF pages.
  The turn (`reader/page-turn.ts`): the page stays put, cut by `clip-path` along a moving crease so
  its text never blurs; the turned part is a narrow opaque roll, never a second page or see-through.
- Audiobook: the player lives in the top bar (`audiobook/header-player.tsx`, with speed), on every
  page. Its page has one reader / with the characters (`analysis.cast`), the book as bars (one per
  part) and no text or analysis. `engine.tsx` keeps an order of parts (`queue`, in localStorage, made
  one at a time behind playback); moving to a part never makes it unless play is asked for.
- Sections: notes, collections and people live in Darsxona tabs (`library/darsxona-tabs.tsx`), not
  the menu; the top search (`layout/command-palette.tsx`) replaces the menu entry and finds Latin
  Uzbek in Cyrillic and back (`otherScript`, `crossScriptTsQuery`). Tahlil is a tab of Metrics
  (`/stats?tab=plans`). Accounts are public by default (0043), private is a choice.
- Page-long chats stay at the newest line with `lib/use-follow-bottom.ts`.
- Taqriz bubble menu: «Iqtibos» wraps the selection in a blockquote AND saves a `quote` note;
  «Qaydnoma» saves a `note` and highlights the text with the `note` mark (`attrs.noteId`,
  `components/taqriz/note-mark.ts`, allowed in `sanitizeDoc`). Video files + `youtube` nodes too.
- Export "with media" (`server/export/bundle.ts`, `/api/export/bundle/[id]`): the server returns a
  manifest (text files + media ids); the browser fetches media and zips it (`lib/bundle-download.ts`,
  fflate) as a web book (.zip) or EPUB 3 — big videos never pass through a function response.
- Study cards `depth: "deep"`: smaller parts, exam-level prompt, then `verifyCards` checks each card
  against the same part (ok / fix / drop). /review maxDuration 300.
- Audiokitob (`server/audiobook.ts`, pure parts in `lib/audiobook-plan.ts`, page
  `/library/[id]/audiobook`, tables `audiobooks` + `audiobook_scripts`, 0025): one deep analysis
  of the whole book (genre, tone, cast with voices, pronunciation, chapters, startPage; scanned PDFs
  are sent as a file) → text split into ~3-min segments that never cross a chapter → per segment a
  cached "director" script (speaker lines, author's words kept, numbers spelled out) → `speak()` in
  gemini.ts (≤ 2 voices per request; 3.8 TTS models use `speechMetadata`, older ones a
  "SpeakerN: …" transcript) → MP3 (lamejs) at `/api/audiobook/[id]/segment/[idx]?v=rev.voiceRev`,
  cached in the browser (Cache API, `blob:` in CSP media-src). Free tier: ~10 speech requests per
  model per day, so `runs()` keeps ≤ 6 requests per segment (short tags join the speech, then the quietest go to the narrator). A new PDF re-runs the analysis via
  `after()`.
- Book structure (`server/book-structure.ts`, columns `book_text_sources.outline/chapters`, 0026):
  PDF bookmarks (stored at index time) + heading-like lines of every page (`headingCandidates`)
  → one AI pass picks the chapters; running headers (`runningLines` → `noise`) are removed from
  the text everything is computed on (`cleanPages`), so chapter `at` offsets match the audiobook
  plan. Found in `after()` on PDF upload, or on the first reader visit.
- Chapters follow the ORIGINAL: the PDF's own contents page (`contentsLines`) is the authority
  (titles verbatim, groups as level 0, maps / appendix included; `subtitle` = the heading inside
  the text, e.g. "Chapter 1" · "BRAN"). Picture pages (`pdfImagePages`, operator list, no
  decoding) are stored in `structure.images`; textless ones are drawn in the reader / audiobook by
  `components/reader/pdf-page.tsx` (pdfjs-dist; worker + JPEG2000/JBIG2 wasm copied to
  public/pdfjs by `scripts/assets/copy-pdfjs.mjs` on postinstall; CSP needs 'wasm-unsafe-eval'). The
  audiobook says a picture page's titles (`withPictureTitles`) and maps chapter offsets onto that
  text (`move`).
- Kitobni o'qish (`/library/[id]/read`, `server/reader.ts`, `components/reader/*`): PDF text
  reflowed into paragraphs (`lib/reflow.ts`), contents, selection menu (Iqtibos / Qaydnoma with
  a thought / Ask AI / copy), saved quotes & notes re-highlighted by `quote_text` (notes keep it
  too), reading page → learning record progress. AI: `prepareAsk({ from: "book", page })`
  explains without spoilers past the page; selection optional (questions about the book).
- `generate(..., { patient: true })` waits out per-minute 429s; the global AI pause is only set
  when every model's retry delay is > 60 s (daily quota), never for a per-minute limit.
- Phone layout: `components/layout/bottom-nav.tsx` (lg:hidden tab bar; hidden on immersive routes
  `IMMERSIVE_RE` = reader / taqriz / write editor). AppShell sets `--bottom-nav` on <html>; anything
  fixed at the bottom (media dock) must sit above `var(--bottom-nav)`.
- Onboarding: tour (first visit only, ends with a link to /guide) + home "Boshlash yo'li" checklist
  (`server/onboarding.ts` checks real data; dismiss key `nodinest-start-hidden`) + the guide page
  `/guide` (text in `src/content/guide.ts`, uz + en; linked from nav and Settings). New features
  should get a guide entry.
- Reader modules: `reader-prefs.ts` (paper / font / size / leading / width, localStorage),
  `reader-settings.tsx` ("Aa"), `reader-side.tsx` (contents / marks / in-book search via
  `/api/book/[id]/search`), `reader-selection.tsx`, `offline.ts` (Cache API `nn-books`).
  sw.js must never delete `nn-books` / `nn-audiobook` caches on activate.
- Audiobook pacing: style prompt for non-3.8 TTS models, 0.55 s between runs and
  `lib/audio-pauses.ts` `stretchPauses` (longer sentence pauses) on the final PCM; bump
  `AUDIO_VERSION` in audiobook-app.tsx when the audio pipeline changes (busts browser cache).
- Audiobook text: the player asks `/api/audiobook/[id]/script/[idx]?fast=1` first
  (`segmentPreview`: cached script, else the book's own text reflowed — no AI), then the full
  speaker script once the voice exists. `bookText()` caches the cleaned book per warm function.
- Sign-in: accounts start with Google only; then username + password (`server/account-security.ts`).
  Without Google or the password: `server/password-reset.ts` and `auth/forgot-password.tsx`, a code to
  an existing account's e-mail and linked bot (shown masked), then a new password, then signed in.
  Raw Better Auth endpoints for these are off in production (`disabledPaths`).
- Public legal pages /privacy and /terms (`src/content/legal.ts`, uz + en): keep them true when
  adding services, cookies or data. Settings → delete account (`server/account.ts`: DB cascade +
  Blob files; never the superadmin). Page counts: Vercel Web Analytics, cookieless, ids stripped (`components/pwa/analytics.tsx`).
- Telegram (`server/monitor/*`, `server/bot/*`, bot @nodinest_bot, env TELEGRAM_BOT_TOKEN +
  TELEGRAM_ADMIN_CHAT_ID): webhook `/api/telegram/webhook` (secret header derived from the token);
  setup with `scripts/ops/telegram-setup.ts`. The admin channel gets suggestions (reply to answer → bot +
  Takliflar), new users, every server error with stack (instrumentation.ts → report.ts, deduped),
  AI-paused notices, Premium payments (✅/❌ buttons, channel admins only) and the daily summary
  (Vercel cron → `/api/cron/daily`, CRON_SECRET). Commands in the channel: /stat /hammaga /arxiv /test.
- Telegram file store is READ-ONLY by default (since the Netlify months, when a function read a part
  from Telegram in > 60 s); the 14 old files were copied back to Blobs (rows bucket "blob", tg_parts kept as
  an extra copy). `TG_MOVE_BIG_FILES=1` turns moving on again. Originally: big files (> 2 MB) move from the blob store to Telegram (`server/tg-storage.ts`): AES-256-GCM parts
  ≤ 19 MB in the storage channel (TG_FILES_KEY — losing it loses the files), Range reads, deleted
  with the file. `/arxiv` or the daily cron moves the rest. Quota per user: 5 GB when ready.
- People: no separate community page — "Profil" (/profile → /u/<me>); people are found from the
  top search's "Foydalanuvçilar" tab (`/api/people` is still there for guests and pickers).
- Profiles: `/welcome` (language, photo, first/last name, unique username, password — required
  before the app), Settings → profile. Social (`server/social.ts`, `/u/[username]`, `/media`): new
  profiles are public, items are public or private one by one (the add form defaults to public, the
  DB to private); a private profile is found by name but only accepted followers see inside
  (`follow_requests`, `canSee`). `/media` is a feed of small cards; "take" (`takeSource`) copies only the
  card. Never expose notes, files or book text of others; a write-up or an audiobook only when its owner
  turned it on (`is_public`, private by default; an audiobook asks first, and others hear only parts
  already voiced).
- Chatlar (`server/dm.ts`, `/chats`, `components/chat/*`, tables `dm_threads` / `dm_messages` /
  `user_blocks`, 0048): one thread per pair (a_id < b_id); RLS lets only the two members read it (no
  superadmin bypass). Anyone may start one with a public profile, a private one only with a follow
  either way; a block stops both sides. New messages by polling GET `/api/dm/[id]?after=` (3 s while
  visible, 8 s when quiet), never server actions (they queue). Files go through `uploadMedia`;
  `fileFor()` in storage lets both members open a message's file and a shared item's cover.
  "Yuborish" (`chat/send-to.tsx`) sends an item card; the receiver may take only the card.
- Chat extras: `chat/outbox.ts` keeps messages on their way outside the page (leaving a chat does
  not lose an upload; `chat/upload-tray.tsx` shows them everywhere, ✕ cancels via AbortSignal);
  `composer.tsx` = hold-to-record voice (slide left cancels, up locks; `wave.ts` stores 40 bars in
  `dm_messages.meta`), emoji/GIF/sticker picker (`emoji-gif.tsx`, KLIPY through `/api/gif`, env
  KLIPY_API_KEY, GIPHY_API_KEY as the other choice; only static.klipy.com / media*.giphy.com URLs accepted), the attach sheet (look before sending).
  Clear chat for me (`a/b_cleared_at`) or both (rows deleted). Reactions (`dm_reactions`, 0051, one
  emoji per person per message; `react()`): the poll sends `rat` and gets every reaction again only when
  `dm_threads.reacted_at` moved. Tap = quick bar, double tap = 👍, a phone swipes a message left to
  answer it. GIFs / photos / videos get pixel sizes (`fitBox`) so a bubble hugs them, a GIF / video
  label and the time on the picture. Presence: `user.last_seen_at`
  (heartbeat in `/api/dm/threads`), `show_online` off hides it both ways.
- Posts (0049): 👍 "Zo'r" likes `post_likes` and comments `post_comments` (text / GIF) on a public
  learning record; Media "Kuzatayotganlarim" = big posts, "Umumiy" = tiles to the post page.
  A public item may share its PDF text (`learning_records.text_public`): others read it at
  `/u/[username]/item/[id]/read` through `sharedTextOwner()` (read-only, never the owner's marks).
- Premium switch off (Admin → Premium, `premiumOn()`): everyone gets the premium limits and every
  `.premium-only` mark / link is hidden by a style in (app)/layout.
- Logo: the name's "Ö" as a paper ring with a red ribbon bookmark, its dots a gold sun and a silver
  crescent moon (day and night, a daily book), on a night-blue tile:
  `LogoSymbol` (brand/logo.tsx), `public/nodinest-icon.svg`, `src/app/icon.svg`; PNGs + the Mac icon by
  `node scripts/assets/make-icons.mjs` (the phone apps' own icons are not regenerated by it).
- Book covers are hardcovers: `.cover-book` (container, cast shadow) > `.cover-3d`; the page block is
  20cqw thick (`--depth`), folded BACK from the cover's right edge (`rotateY(-90deg)`; +90 folds it over
  the cover and hides its right side), inset 2 % so the boards stand out; its far end's border is the back
  board's edge. Only TWO 3D planes (face + pages): a separate back-board plane made the browser re-sort
  them while scrolling (flicker). Turned -24° at rest; hover (`.cover-book:hover`, `a.group:hover .cover-book` —
  never a wider `.group`) lifts 8 px, turns to -36° and sweeps a light over the cover once (`.cover-glare`
  keyframes) with a soft `.cover-sheen`; with a mouse the book also leans to the pointer and its light
  follows it (`library/book-tilt.tsx`, one document listener → --rx/--ry/--gx/--gy on that book); `.cover-3d` has `pointer-events: none` so a turned book
  reaching past its box never hovers its neighbour. `CoverPicture` stays invisible until it decided
  its fit (ref + onLoad), then fades in once — no jump after load. A cover is NEVER cut (its title must
  show): ≤ 15 % off the frame's shape → `object-fill` (fitted exactly, stretched that little), else whole on
  a blurred copy; only YouTube thumbnails (black bands) use `object-cover`. Our files get a
  srcset (320/480/720, `lib/cover-url.ts`, `COVER_V`), other hosts their large size (`sharperCover`).
  Scrolling shelves (home "reading") leave room inside (pt / px / pb, `scroll-px`) and fade their ends.
  Videos: lift, dim, play button with a pulse ring, a red progress line; a small play mark when idle.
- Covers: podcasts / interviews are a vinyl record half out of its sleeve (`.rec`, spins on hover,
  nothing behind it); a picture that fails to load becomes the title cover (`cover-picture.tsx`,
  `cover-typo.tsx`); `/api/files/[id]?w=` reads short phone JPEGs (`failOn: "none"`) and falls back
  to the original. Media tiles are one box each with the animated cover inside (no raw pictures).
  the year's Röznoma book gets `.journal-doc` in the editor (ruled paper, ornamented months).
- Guests (not signed in): `(app)/layout` renders `layout/guest-shell.tsx`; pages that are public use
  `pageContextOrGuest()` / `apiUserOrGuest()` / `runOpen()` with `GUEST` (a nil uuid, sees only what is
  public): /media, /u/*, /guide, public covers, people search, comments. Every other page still calls
  `pageContext()` and goes to /login; an action that needs a profile toasts "Profil ochish".
- Phone layout: ☰ at the top left opens the menu; the bottom bar is up to five sections the person
  picked (`lib/phone-tabs.ts`, Settings → Menu; home, Darsxona, Media, Chats, Profile by default), icons
  only, and the menu leaves out what is on the bar; the theme and sign-out sit at the menu's foot (no
  avatar menu on phones). Home and Profile are separate; Review and Metrics are menu items again.
  Tablets (768+) get the narrow side menu instead of the bar (`--bottom-nav` is 0 there). Phones never
  zoom on a tap (16 px fields, `touch-action: manipulation`); drag-to-reorder measures places once.
  `pwa/install-banner.tsx` invites phone browsers to install (Android prompt, iPhone steps). The
  browser's install offer is caught in <head> (`lib/install-script.ts`) and shared by
  `lib/install-prompt.ts`, so Settings → App always has the real "install" button; the manifest has
  screenshots (`public/screenshots`, Android's richer install dialog) and `launch_handler`.
  Section colours are five families (`SECTION_HUE`). Covers come as small copies (`coverSrc(r, w)` →
  `/api/files/[id]?w=480`, sharp, cached a month). Chat messages never go to the bell (only push /
  Telegram, one ring per sender per 2 min); a new public post rings the owner's followers (`post`).
- Navigation: Takliflar left the menu (a quiet link under it + Settings → Help; the inbox lives in
  Admin); Review and Metrics are menu items. The menu order (`lib/nav-order.ts`) is one list: a drag in
  the menu (`fillOrder` keeps bar sections in place on phones) and Settings → Menu show the same order;
  one "Menyuni asl holiga" resets the order and the phone bar together. Phones open Settings on a list
  of sections (each its own page with a way back); signing out is at the list's foot, not in the menu.
  "Yuborish" offers only the phone's own share sheet and a copied link (no per-app buttons).
  Signing out asks first (`settings/sign-out.tsx`, also from the avatar menu); "delete account" sits
  under it in the Settings list. Default menu order: home, Darsxona, Media, Chats, then the rest.
- The top search (`layout/command-palette.tsx`, `/api/search/quick?in=`) has icon tabs like
  Telegram's: all (people + posts + my Darsxona), Darsxona (`quickSearch`), people (`searchPeople`)
  and kind icons (book / video / podcast / course / document → `MEDIA_KINDS`) that search others'
  posts. A tap picks one; a double tap pins it (`nn:search-pins`) and pinned ones are searched together (`searchMedia`: title or poster, both alphabets; a private profile's only for
  its followers; a kind with no words lists its newest). Media has no search box of its own.
- Web Push (`server/push.ts`, table `push_subscriptions`, 0050, sw.js "push"): every `notify()` also goes
  to the browsers the person allowed (Settings → Notifications). Needs VAPID_PUBLIC_KEY and
  VAPID_PRIVATE_KEY in Vercel (VAPID_SUBJECT optional); the page asks GET /api/push for the key.
- Audiobook parts report real progress (`job_progress`, `segmentProgress`, GET
  `/api/audiobook/[id]/progress?idx=`); the ring uses it, the time estimate only fills between steps.
- `rebuildYearBook()` (day page → "Kitobni yangilash") writes every day of the year again in the
  current layout.
- Plan messages in Telegram (`sendReminders` in server/roznoma.ts, `/api/cron/reminders`): the day's list
  in the morning (`user.notify.morningAt`, 07:00), each timed plan with its alarm on at its time (15 min
  window), what is left in the evening (`eveningAt`, 21:30; "off" stops one; Settings → Notifications,
  `lib/notify-prefs.ts` `readPlanTimes`). Each once a day (rate_limits keys). Triggered every minute by
  Vercel cron every minute and once by the daily cron.
- The minute cron must not wake Neon (free compute is 100 CU-hours a month): `/api/cron/reminders`
  reads the cached moments (`server/remind-schedule.ts`, `unstable_cache`, 6 h, tag `remind-plans`,
  `remindPlansChanged()` after plan / time / bot / timezone changes) and `dueNow` (lib/remind-due.ts);
  only a due moment touches the database ("idle" otherwise). Book formatting runs only then + daily.
- Offline mode (Settings → App, `lib/offline-sync.ts`, `/api/offline` = `server/offline.ts` manifest):
  on by itself everywhere (a switch turns it off); every 12 h the worker warms the pages
  (`warm` in sw.js, 2 at a time, progress over a MessagePort) with their `_next/static` chunks and
  covers, and the reader's `nn-books` keeps the text of books in progress. `/offline` lists saved pages.
  Reading progress made offline waits in the outbox (`progress` job). The Mac app reloads by itself
  when the network is back (NWPathMonitor).
- Notifications: `server/notifications.ts` (`notify()` = bell + Telegram when linked and on; table
  `notifications`, kept 60 days, page `/notifications`). Switches `user.notify` (`lib/notify-prefs.ts`,
  Settings → Notifications). The bot is linked with `/start link_<code>` (signed, 15 min, one use).
  New kinds need `PREF_OF` and `notifications.kind.*` in all locales. Daily cron: `dailyNudges`.
- Premium for **Telegram Stars** (`server/stars.ts`, ON since 2026-11-22, `starsMonth` 100 ⭐; 3 months −10 %,
  a year −20 %): /premium → `starsLinkAction` → a signed `createInvoiceLink` (payload `pr.<user>.<months>.
  <stars>.<exp>.<mac>`), the bot checks it on `pre_checkout_query` and on `successful_payment` writes one
  `payments` row per Telegram charge id (method "stars") and moves premium_until; "/start premium" in
  @nodinest_bot offers the plans to a linked account, else sends them to /premium. allowed_updates must
  include pre_checkout_query (scripts/ops/telegram-setup.ts).
- Premium (`server/premium.ts`, `/premium`, Admin → Premium): manual payments (card / Payme /
  Click) confirmed by the admin; plan limits (aiDaily, audiobook, studyCards, listenMinutes, ads)
  are admin settings; `gate()` in ai/study.ts and `limitsFor()` enforce them (PREMIUM_REQUIRED).
- Ads (`server/ads.ts`, Admin → Ads): labelled cards at the end of the home page and under the side
  menu, free plan only, clicks counted through `/api/ads/[id]`.
- Audiobook voices: language from the analysis → `speechLanguage()` (languageCode + native
  pronunciation style), strong emotions, no breathing; age-aware voices (AGE_VOICES); voice
  samples `/api/audiobook/[id]/preview` (12 a day). The player highlights lines by `x-nn-marks`
  (exact line start times from the server).
- Taqriz / book AI panel: "Imlo va grammatika" (proofread: selection or current chapter, changed
  words highlighted, one click to apply).
- Legal pages must forbid pirated PDFs and sharing books / audiobooks (also shown under uploads).
- Taqriz find/replace: `components/taqriz/find.ts` (decorations; folds case + Uzbek apostrophes).
- Phone chats: the talk's height follows `visualViewport` (`--vvh`, plus `interactiveWidget:
  resizes-content`), so the keyboard never pushes it off; pulling the messages down hides the keyboard.
  Voice: what the finger does while the mic opens is kept (`starting` / `afterStart` in composer.tsx);
  a lost touch (pointercancel) locks the recording instead of sending it. Pictures, videos and GIFs open
  in `chat/media-viewer.tsx` (swipe, ← →, download). `/api/files` answers open-ended ranges in 2 MB
  pieces (phones ask `bytes=0-` for a video).
- Voice messages (`chat/voice-cache.ts`, `VoiceNote` in parts.tsx): fetched whole (3 at a time) when the
  bubble nears the screen and played from a `blob:`, so a tap plays at once; tapped before it came →
  ✕ in a ring with the real progress, and `unlockPlayer` plays a moment of silence inside the tap so
  phones let it start by itself on arrival. My own recording is seeded under its new file id after the
  upload (never downloaded); the bubble on its way is the same player with the upload ring. The bars
  come from the levels heard while recording (`waveOfLevels`), no decoding before sending. sw.js
  `file()` answers at once and writes its offline copy in `waitUntil`.
- A message's window (`chat/message-menu.tsx`, Radix Popover anchored to the bubble; tap or right click):
  quick reactions + every emoji, then Reply / Copy / Save / Pin / Forward / Select / Delete. Pin:
  `dm_threads.pinned_id/pinned_at` (0053, either side, a bar under the header; the poll sends `pat`).
  Forward (`forwardMessages`): copies into another of my talks with `meta.fwd.name`; files stay the
  same files (fileFor lets the new talk open them). Select: a mark column (press and slide to mark many,
  mouse drag works on bubbles), then copy / forward / delete: the bin shows only when one of mine is
  chosen, only mine are deleted (for both), and a mix says so in the question. A deleted message
  vanishes for both without a "message deleted" line: rows stay soft-deleted only so the poll
  (`deletedSince`) can tell the other side; every list, preview and reply quote skips them. A reaction is the emoji
  itself (no pill) standing half over the bubble's lower edge, with a tiny face of who put it. The
  quick row is the person's own (`lib/quick-reactions.ts`, "nn:quick-reactions", per device): the
  arrow opens every emoji, "Change" picks a place and the next emoji goes there. Stickers
  (`gif.sticker`) have no bubble.
- Never use the browser's `confirm()` / `alert()` ("…roznoma.app says"): call `ask({ message, remove })`
  / `tell(message)` from `components/ui/ask.tsx` (one centred window, `AskHost` in the root layout),
  or `ConfirmButton` for a button. Radix menus / popovers animate with `data-[state=open]:animate-*`
  only: a plain `animate-scale-in` keeps a closed one on screen.
- The profile form waits for a photo still going up before it saves (Save pressed early used to keep
  the old picture); saved, Settings goes back to its list and the profile editor closes.
- Chat photos go lighter (`lib/compress-image.ts`, ≤ 2560 px JPEG 85%) unless "send in full quality"
  is ticked in the attach sheet; a picture going up shows its ring and ✕ on itself.
- Android app (`apps/mobile/android`): release builds are signed with the key in
  `~/Library/Application Support/Roznoma/android/` (keystore.properties; back it up — updates need the
  same key). Build: JAVA_HOME=openjdk@21, ANDROID_HOME=/opt/homebrew/share/android-commandlinetools,
  `./gradlew assembleRelease`, `gh release upload apps Roznoma-<v>.apk --repo MDNoDX/nodinest`, `/api/download/android`.
  Android's back button closes an open window, then goes back, then minimizes (`listenForBack`).
- Home on phones: the day's plan first, one sideways row of "reading", small counters, no finished
  wall / latest notes there (on a computer the latest notes sit in the side column); an odd counter gets a
  "Metrics →" tile beside it on phones; counters are small on phones, big cards from md up; action
  chips are all in sight (no sideways scroll). No favourite authors or ranked collections on home.
  The phone menu foot: theme, language globe (`layout/locale-toggle.tsx`, cycles) and the guide.
- Resource form order: type (one row of icons, the name + hint below) → find online → basics →
  classification → people → details → PDF (closed) → more. The item page keeps "O'qish" closed, has
  one "Savollar tuzish" button (quotes / notes come from "My notes and quotes") and icon-only actions
  on phones; "Mening o'qishim" has no short review field. The note form puts Iqtibos first and keeps
  the source & details closed (no verification select).
- One-day plans (`repeat: once`) are deleted a week after their day (`dropOldOnce`, on /plans).
- Settings: sign-out and delete account sit in the Profile tab (both ask first); the Menu tab shows
  the phone bar on phones and the menu order on computers; shortcuts are hidden on phones. Taking
  someone's post / shared card asks first (`ui/ask-first.tsx`). The profile has no "what others
  see" card; /u/<me>/items lists every item with its switch (asks about write-up / audiobook /
  text) and a link to the post. The assistant answers short by default with `thinkingLevel: LOW`; a live talk gets at most ONE tool round (then `functionCallingConfig: NONE`), answers from the profile (library, notes, goals) instead of list tools, and a round with only show_card + words ends the turn (first sound ≈ 2.5 s);
  barge-in in the live talk triggers on normal speech (`BARGE_LEVEL` 0.12).
- Resource types people pick: five (`MAIN_TYPES`: book, course = "Darslik", article (files too, may
  carry a PDF), video, podcast). `file` / `other` stay for old rows; filters fold relatives together.
- Comments like Instagram (0054): `post_comments.parent_id` (thread top, one level) + `reply_to_id`
  (a reply to a reply shows "@writer"), `comment_likes` (👍, double tap; the owner's like shows),
  `likers(kind, id)` → `media-feed/likers-dialog.tsx` (the post's like number opens it too). Removing
  a top comment soft-deletes its replies. Links to a comment are `?c=<id>` (opens the thread, lights it).
  Notifications `reply` / `comment_like`. Settings → "My activity" (`server/activity.ts`,
  `settings/activity-panel.tsx`): liked posts, my comments, liked comments; sort, date range, select
  mode and bulk removal of only my own rows.
- Posts count sends (`learning_records.shares`, 0052, `countShare`, from SendTo); my own public item
  shows its 👍 / comments / shares in Darsxona (`myPostStats`).
- Desktop apps: `/api/download/mac|windows|android` redirects to the asset in the public GitHub release
  `apps` of MDNoDX/nodinest (`RELEASE_BASE` in lib/app-versions.ts); rebuild with `apps/mac/build.sh` /
  `apps/windows npm run build`, `gh release upload apps <file> --repo MDNoDX/nodinest`, then bump `APPS`.
- Books have their own details (publisher entity, pages, original + edition date). Every other
  type shares one set in `media_details` (release date, duration, "where", language, link;
  courses + lesson count). `BOOK_LIKE` / `MEDIA_LIKE` in validation.ts decide which.
- Taqriz = one Tiptap JSON document per (user, resource) in `writeups`; always store it through
  `sanitizeDoc` (lib/writeup-doc.ts allowlist). Headings are the optional chapters/outline.
- Text search normalisation exists twice and must match: `nodinest.nn_norm()` (SQL) and
  `normalizeText()` (TS).
- Client components cannot receive functions from server components (pass preformatted
  strings, e.g. `BarChart` takes `display`). Shared defaults for forms live in `*-value.ts`.
- New UI strings: add to `messages/uz.json`, `ru.json` AND `en.json` (unit test enforces parity and
  placeholders). Uzbek is written in the **2026 Latin alphabet** (law OʻRQ–1184: Ö Ğ Ş Ç instead of
  Oʻ Gʻ Sh Ch; "ng" is not a separate letter): write it so, or run `npx tsx scripts/i18n/uz-latin.ts
messages/uz.json` (ICU-aware; `lib/uz-latin.ts`, foreign words kept). A test fails on old letters.
  Uzbek Cyrillic (`uz-Cyrl`) is GENERATED: after editing uz.json run `npx tsx scripts/i18n/uz-cyrl.ts`
  (a test checks it); content (guide, legal, templates, export labels) is converted at runtime
  (`lib/uz-cyrl.ts`, `uzScript()` / `isUz()` in i18n/config). Locale-name keys: `localeKey()`.
  `node scripts/i18n/check-i18n-keys.mjs` (also a unit test) finds t("…") keys missing from en.json.
  Search folds both alphabets (nn_norm / normalizeText: ş→sh ç→ch ö→o ğ→g). AI prompts take the
  answer language from `aiLanguage(locale)` (i18n/config.ts).

- The day told aloud (`roznoma/day-audio.tsx`, `day_logs.audio`): recordings stay sound and go into
  the year's book as `audio` nodes; text is an optional step per recording. Books with sound export
  to EPUB 3 or the web book: PDF readers do not play audio, so a PDF only names the recording.

- Background jobs (`server/jobs.ts`, `job_progress.state/label/result`, 0056): study cards
  (`startCardsJobAction`, GET `/api/jobs/cards`) and audiobook preparation (`startAudiobookAction`,
  GET `/api/jobs/audiobook?id=`) run in `after()`; pages poll, show `ui/job-bar.tsx` (percent that creeps
  between steps, Cancel, "you can leave"); a cancel stops at the next step (`JobCancelled`); a job silent
  for 6 min reads as failed. Questions: most likely exam questions first, no catalogue / link trivia; a
  widely known work without notes gets questions on its well-known content (source "general knowledge").
- Full transcripts can carry a konspekt per 1 / 5 / 10 minutes (`transcripts.interval_seconds`, `parts`,
  0057): segments of 60 / 75 s meet every edge, finished parts get their konspekt (one-minute parts five at
  a time, text only, not counted as listening minutes); the final text puts each part's konspekt first.
- Covers from any link (`server/cover-link.ts` `findCover`): the picture, page candidates, Google Books
  ids, ISBNs → Open Library, Pinterest oEmbed, then a title search (what was searched / the form's title /
  page title / slug) over Open Library + Google Books (title must match) and Bing images; the sharp
  book-shaped picture wins; kept as our own WebP. Write-up links → media: `server/link-media.ts`.

## Installed apps (`apps/`, see apps/README.md)

`apps/mobile` (Capacitor: iOS + Android), `apps/windows` (Electron), `apps/mac` (Swift). All open the
live site; `lib/native.ts` + `components/pwa/native-bridge.tsx` add what only an app can do. Sign-in:
`/app-login?from=mobile` → `roznoma://auth?code=` → `/api/app/handoff`. Alarms: `/api/roznoma/upcoming`
→ local notifications. `docs/README.md` is the map of the repo.

## Rendering model

`cacheComponents` is **off** on purpose: almost every route reads the session. Pages use
`export const dynamic = "force-dynamic"` and `pageContext()` from `src/lib/page.ts`.

## Commands

`npm run dev` (port 3000; this machine uses 3100 via .claude/launch.json),
`npm run typecheck && npm run lint && npm test`, `npm run test:e2e`,
`npm run db:generate` then `npm run db:migrate`. drizzle-kit `generate` is interactive when
it suspects a rename — split such schema changes into two steps.

## Local environment

Postgres.app at 127.0.0.1:5432 (user `mdnodx`): DBs `nodinest`, `nodinest_test`, `nodinest_e2e`.
`.env.local` holds local secrets (gitignored). The launch config `nodinest-dev-ai` injects
`GEMINI_API_KEY` from `~/Library/Application Support/Nodogram/gemini.key` without writing it
to the repo. Gemini free quotas are per model: `GEMINI_FALLBACK_MODELS` lists free fallbacks.

Production runs on **Vercel Pro** (team `mdnodx`, project `nodinest`, region fra1) at **https://roznoma.app**
(www → 308 to it; nodinest.vercel.app still answers). It moved back from Netlify Free (2026-11-21…29, now
over its usage, 503) on 2026-11-29; the Netlify months were merged into the live database (newer
`updated_at` wins, re-adds kept once). A push to `main` deploys; `vercel.json` runs `npm run db:migrate` in
the production build (a failed migration stops the deploy) and holds the crons: `/api/cron/reminders`
every minute (cron-job.org is no longer needed), `/api/cron/daily` at 04:00 UTC. maxDuration up to 300
works. The CLI for this account: `vercel --global-config ~/.config/vercel-mdnodx` (the default CLI login
is someone else's — never use it here). Database: Neon Frankfurt (`EU_DATABASE_URL[_UNPOOLED]`, preferred by
src/db/index.ts and the scripts); the us-east `DATABASE_URL` is the stale Netlify-era copy. Dumps:
~/Library/Application Support/Roznoma/db-dumps/2026-11-29/ (and the Netlify blobs next to them).
Neon is on Postgres 18: use `/opt/homebrew/opt/libpq/bin` (pg_dump 18) for dumps.

Env: `vercel env ls` / `vercel env add` with the config above (never print values); `.env.netlify` is
the local master copy of the values (gitignored).
Offline/PWA: `public/sw.js` (registered in production only by `components/pwa/pwa.tsx`):
cache-first static, SWR images, network-first pages with cached fallback + `/offline`; caches and
`nn:*` localStorage are wiped on sign-out. Bump `VERSION` in sw.js when its rules change.
Icons: `node scripts/assets/make-icons.mjs`. To test the SW locally use the `nodinest-prod` launch config
(after `next build`) — it only runs public pages, since prod cookies need HTTPS.
Files: Vercel Blob, private store (`server/blob-store.ts`, keys under `files/`: a manifest + 3 MB parts per
file, range reads from the parts). Development and tests use a `.blobs/` folder (`NN_REMOTE_BLOBS=1` to try
the live store from this Mac). Uploads in parts via `/api/blob/upload`
(signed ticket), served via `/api/files/[id]`. `files.bucket` = "blob" | "telegram" (0055).
PDF text: `unpdf` → `book_pages` (FTS) in `server/booktext.ts`.

## Mac app (`apps/mac/`)

App versions people download live in `src/lib/app-versions.ts` (`APPS`: version + release file); the
Mac app reads `/api/app/version` and offers a newer DMG itself (daily, or "Check for updates"). Since
1.3 it is a program, not a browser window: transparent title bar in the page's colour (PAGE_SCRIPT
posts `bg`), no Reload / Inspect in the context menu (`AppWebView`), a Dock badge (unread chats +
bell from `/api/dm/threads?count`), plan alarms as macOS notifications from `/api/roznoma/upcoming`
(UNUserNotificationCenter, ring while closed), Cmd+, = Settings. Settings → App shows the real
programs first on computers; the browser's web-app install is only a small link.

Native AppKit + WKWebView wrapper around the production site (`./apps/mac/build.sh` → universal
`dist/NodiNest.app` + `dist/NodiNest-<ver>.dmg`, ad-hoc signed). Google blocks sign-in inside web
views, so Google navigations open `ASWebAuthenticationSession` on `/app-login`, which returns
`nodinest://auth?code=…` (one-time, hashed, 2 min — `server/app-handoff.ts`); the app redeems it
at `/api/app/handoff`. Downloads use a Save sheet (no folder-permission prompt). Point it at a
local server with `defaults write app.nodinest.mac NodiNestBaseURL http://localhost:3100`
(delete it afterwards); `NODINEST_DEBUG=1` prints navigation/download logs to stderr.
