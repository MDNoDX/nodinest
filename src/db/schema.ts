/**
 * NodiNest database schema (PostgreSQL, schema "nodinest").
 *
 * Layout:
 *   1. Auth tables (Better Auth): user, session, account, verification
 *   2. Shared catalog: people, resources (+ type-specific details), categories,
 *      catalog tags, contributors, identifiers, links, relations
 *   3. Personal data (private by default, RLS-protected): learning records,
 *      study sessions, notes/quotations, personal tags, collections, goals
 *   4. Collaboration & ops: suggestions, audit log, files, AI, settings,
 *      rate limits
 *
 * Search vectors, trigram indexes, RLS policies and the nn_norm() function
 * live in the hand-written SQL migration (drizzle/0001_*.sql). See
 * docs/SCHEMA.md for design notes.
 */
import type { BookBlock } from "@/lib/book-blocks";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  bigint,
  pgSchema,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const nodinest = pgSchema("nodinest");

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () =>
  ts("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ─── Enums ──────────────────────────────────────────────────────────────────
export const userRole = nodinest.enum("user_role", ["user", "superadmin"]);
export const userStatus = nodinest.enum("user_status", ["active", "suspended"]);
export const resourceType = nodinest.enum("resource_type", [
  "book",
  "course",
  "video",
  "lecture",
  "interview",
  "article",
  "podcast",
  "file",
  "other",
]);
export const verificationStatus = nodinest.enum("verification_status", [
  "unverified",
  "verified",
  "disputed",
]);
export const contributorRole = nodinest.enum("contributor_role", [
  "author",
  "editor",
  "translator",
  "speaker",
  "host",
  "guest",
  "instructor",
  "narrator",
  "illustrator",
  "other",
]);
export const identifierScheme = nodinest.enum("identifier_scheme", [
  "isbn13",
  "isbn10",
  "doi",
  "youtube",
  "wikidata",
  "openlibrary",
  "other",
]);
export const linkKind = nodinest.enum("link_kind", [
  "source",
  "reference",
  "official",
  "read",
  "purchase",
  "social",
  "other",
]);
export const relationKind = nodinest.enum("relation_kind", [
  "edition_of",
  "translation_of",
  "part_of",
  "related",
]);
export const learningStatus = nodinest.enum("learning_status", [
  "planned",
  "in_progress",
  "completed",
  "paused",
  "abandoned",
]);
export const progressUnit = nodinest.enum("progress_unit", [
  "pages",
  "chapters",
  "minutes",
  "percent",
  "lessons",
]);
export const noteKind = nodinest.enum("note_kind", ["note", "quote"]);
export const visibility = nodinest.enum("visibility", ["private", "public"]);
export const goalMetric = nodinest.enum("goal_metric", [
  "minutes",
  "sessions",
  "completed_resources",
  "pages",
  /** Progress = done steps / all steps (goal_steps). */
  "steps",
]);
export const routineRepeat = nodinest.enum("routine_repeat", ["daily", "weekly", "once"]);
export const goalPeriod = nodinest.enum("goal_period", ["day", "week", "month", "year"]);
export const goalStatus = nodinest.enum("goal_status", ["active", "achieved", "archived"]);
export const suggestionOp = nodinest.enum("suggestion_op", ["create", "update", "archive"]);
export const suggestionTarget = nodinest.enum("suggestion_target", ["person", "resource"]);
export const suggestionStatus = nodinest.enum("suggestion_status", [
  "pending",
  "approved",
  "rejected",
  "withdrawn",
]);
export const filePurpose = nodinest.enum("file_purpose", [
  "cover",
  "portrait",
  "attachment",
  /** Images / PDFs / audio sent to the AI or embedded in a taqriz. */
  "media",
]);
export const textSourceKind = nodinest.enum("text_source_kind", ["file", "url"]);
export const textSourceStatus = nodinest.enum("text_source_status", ["pending", "ready", "failed"]);
export const aiActionStatus = nodinest.enum("ai_action_status", [
  "proposed",
  "completed",
  "failed",
  "rejected",
]);
export const aiMessageRole = nodinest.enum("ai_message_role", ["user", "model"]);

// ─── 1. Auth (Better Auth) ──────────────────────────────────────────────────
export const user = nodinest.table(
  "user",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Public handle, unique (case-insensitive); chosen on first sign-in (/welcome). */
    username: text("username"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    /** Premium while this is in the future (set when the admin confirms a payment). */
    premiumUntil: ts("premium_until"),
    /** The profile (/u/<username>) and its public items can be seen by others. */
    profilePublic: boolean("profile_public").notNull().default(true),
    /** Last seen on the site (a heartbeat while a page is open). */
    lastSeenAt: ts("last_seen_at"),
    /** Show "online / last seen"; off hides it both ways. */
    showOnline: boolean("show_online").notNull().default(true),
    /** Notification switches and plan message times (lib/notify-prefs.ts); a missing key means on / the default. */
    notify: jsonb("notify").$type<Record<string, boolean | string>>().notNull().default({}),
    bio: text("bio"),
    /** Optional, private: only the owner (and the site admin) sees it. */
    phone: text("phone"),
    /** Default plans were created (once, so deleting them all sticks). */
    plansSeeded: boolean("plans_seeded").notNull().default(false),
    // Never settable from the client (Better Auth additionalFields input:false).
    role: userRole("role").notNull().default("user"),
    /** Parts of the admin given by the superadmin (lib/admin-perms.ts). */
    adminPerms: text("admin_perms")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: userStatus("status").notNull().default("active"),
    locale: text("locale").notNull().default("uz"),
    timezone: text("timezone").notNull().default("Asia/Tashkent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("user_email_uq").on(sql`lower(${t.email})`),
    uniqueIndex("user_username_uq").on(sql`lower(${t.username})`),
    check(
      "user_username_chk",
      sql`${t.username} IS NULL OR ${t.username} ~ '^[a-z][a-z0-9_]{2,29}$'`,
    ),
  ],
);

export const session = nodinest.table(
  "session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = nodinest.table(
  "account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("account_user_idx").on(t.userId),
    uniqueIndex("account_provider_uq").on(t.providerId, t.accountId),
  ],
);

export const verification = nodinest.table(
  "verification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ─── Files (object storage metadata) ────────────────────────────────────────
export const files = nodinest.table(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    bucket: text("bucket").notNull(),
    path: text("path").notNull(),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /**
     * Set when the file was moved to Telegram (bucket "telegram"): encrypted
     * ≤ 19 MB parts in the storage channel (server/tg-storage.ts).
     */
    tgParts: jsonb("tg_parts"),
    purpose: filePurpose("purpose").notNull(),
    // Catalog files (covers/portraits) are readable by any signed-in user;
    // attachments stay owner-only.
    isCatalog: boolean("is_catalog").notNull().default(false),
    // Personal attachment linked to a resource (owner-only).
    resourceId: uuid("resource_id").references((): AnyPgColumn => resources.id, {
      onDelete: "set null",
    }),
    uploadedAt: ts("uploaded_at"),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    uniqueIndex("files_path_uq").on(t.bucket, t.path),
    index("files_owner_idx").on(t.ownerId),
    index("files_resource_idx").on(t.resourceId),
  ],
);

// ─── 2. Shared catalog ──────────────────────────────────────────────────────
/**
 * Flexible historical dates (EDTF subset). Unknown stays NULL.
 *   "1499" / "1499-05" / "1499-05-12"   exact (partial ISO)
 *   "1150~"                              approximately
 *   "1100/1200"                          somewhere in this range (also centuries)
 */
const PD = "-?[0-9]{1,4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?";
const partialDateCheck = (col: string) =>
  sql.raw(`${col} IS NULL OR ${col} ~ '^(${PD}~?|${PD}/${PD})$'`);

export const people = nodinest.table(
  "people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    shortDescription: text("short_description"),
    biography: text("biography"),
    birthDate: text("birth_date"),
    deathDate: text("death_date"),
    nationality: text("nationality"),
    roles: text("roles")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    activityAreas: text("activity_areas"),
    portraitUrl: text("portrait_url"),
    portraitFileId: uuid("portrait_file_id").references(() => files.id, { onDelete: "set null" }),
    websiteUrl: text("website_url"),
    verification: verificationStatus("verification").notNull().default("unverified"),
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    check("people_birth_date_chk", partialDateCheck("birth_date")),
    check("people_death_date_chk", partialDateCheck("death_date")),
    index("people_updated_idx").on(t.updatedAt),
  ],
);

export const personAliases = nodinest.table(
  "person_aliases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
  },
  (t) => [index("person_aliases_person_idx").on(t.personId)],
);

export const personLinks = nodinest.table(
  "person_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: linkKind("kind").notNull().default("reference"),
    url: text("url").notNull(),
    label: text("label"),
  },
  (t) => [index("person_links_person_idx").on(t.personId)],
);

export const resources = nodinest.table(
  "resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: resourceType("type").notNull(),
    title: text("title").notNull(),
    originalTitle: text("original_title"),
    description: text("description"),
    coverUrl: text("cover_url"),
    coverFileId: uuid("cover_file_id").references(() => files.id, { onDelete: "set null" }),
    language: text("language"),
    // Edition the user read (year or date).
    publicationDate: text("publication_date"),
    // Original publication / writing date of the work.
    originalDate: text("original_date"),
    sourceUrl: text("source_url"),
    verification: verificationStatus("verification").notNull().default("unverified"),
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    check("resources_pubdate_chk", partialDateCheck("publication_date")),
    check("resources_origdate_chk", partialDateCheck("original_date")),
    index("resources_type_idx").on(t.type),
    index("resources_updated_idx").on(t.updatedAt),
  ],
);

/** Book / course-material specific metadata (1:1 with resources). */
/** Publishers are catalog entries like people: written once, then picked. */
export const publishers = nodinest.table(
  "publishers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    city: text("city"),
    country: text("country"),
    description: text("description"),
    websiteUrl: text("website_url"),
    /** When it was founded (free text: a year or a date) and by whom. */
    foundedOn: text("founded_on"),
    founder: text("founder"),
    /** publisher | channel (YouTube…) | podcast | website (a platform) | organization */
    kind: text("kind").notNull().default("publisher"),
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("publishers_updated_idx").on(t.updatedAt),
    check(
      "publishers_kind_chk",
      sql`${t.kind} IN ('publisher', 'channel', 'podcast', 'website', 'organization')`,
    ),
  ],
);

export const bookDetails = nodinest.table("book_details", {
  resourceId: uuid("resource_id")
    .primaryKey()
    .references(() => resources.id, { onDelete: "cascade" }),
  publisherId: uuid("publisher_id").references(() => publishers.id, { onDelete: "set null" }),
  pageCount: integer("page_count"),
  originalLanguage: text("original_language"),
  readingUrl: text("reading_url"),
});

/** Video / lecture / interview / podcast / article metadata (1:1). */
export const mediaDetails = nodinest.table("media_details", {
  resourceId: uuid("resource_id")
    .primaryKey()
    .references(() => resources.id, { onDelete: "cascade" }),
  platform: text("platform"),
  channel: text("channel"),
  /** The channel / podcast / site entry (in "Nashriyot va kanallar"). */
  publisherId: uuid("publisher_id").references(() => publishers.id, { onDelete: "set null" }),
  durationSeconds: integer("duration_seconds"),
  /** Courses: number of lessons. */
  lessonCount: integer("lesson_count"),
  transcript: text("transcript"),
  transcriptUrl: text("transcript_url"),
});

export const resourceContributors = nodinest.table(
  "resource_contributors",
  {
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "restrict" }),
    role: contributorRole("role").notNull().default("author"),
    position: smallint("position").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.resourceId, t.personId, t.role] }),
    index("contributors_person_idx").on(t.personId),
  ],
);

export const resourceIdentifiers = nodinest.table(
  "resource_identifiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    scheme: identifierScheme("scheme").notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    // Not unique: each user keeps their own copy of a book (personal catalogs).
    index("identifiers_scheme_value_idx").on(t.scheme, t.value),
    index("identifiers_resource_idx").on(t.resourceId),
  ],
);

export const resourceLinks = nodinest.table(
  "resource_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    kind: linkKind("kind").notNull().default("reference"),
    url: text("url").notNull(),
    label: text("label"),
  },
  (t) => [index("resource_links_resource_idx").on(t.resourceId)],
);

export const resourceRelations = nodinest.table(
  "resource_relations",
  {
    fromId: uuid("from_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    kind: relationKind("kind").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fromId, t.toId, t.kind] }),
    check("relations_no_self_chk", sql`${t.fromId} <> ${t.toId}`),
    index("relations_to_idx").on(t.toId),
  ],
);

/** Global, admin-managed topic taxonomy (nestable). */
export const categories = nodinest.table(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    nameUz: text("name_uz").notNull(),
    nameEn: text("name_en").notNull(),
    nameRu: text("name_ru"),
    description: text("description"),
    parentId: uuid("parent_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("categories_parent_idx").on(t.parentId),
    foreignKey({
      columns: [t.parentId],
      foreignColumns: [t.id],
      name: "categories_parent_fk",
    }).onDelete("set null"),
  ],
);

export const resourceCategories = nodinest.table(
  "resource_categories",
  {
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.resourceId, t.categoryId] }),
    index("resource_categories_cat_idx").on(t.categoryId),
  ],
);

/**
 * Tags. owner_id NULL = shared catalog tag (attached to resources);
 * owner_id set = a user's private tag (attached to that user's notes).
 */
export const tags = nodinest.table(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalized: text("normalized").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("tags_owner_norm_uq").on(t.ownerId, t.normalized).nullsNotDistinct()],
);

export const resourceTags = nodinest.table(
  "resource_tags",
  {
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.resourceId, t.tagId] }),
    index("resource_tags_tag_idx").on(t.tagId),
  ],
);

// ─── 3. Personal data (RLS: user_id = app.user_id) ──────────────────────────
export const learningRecords = nodinest.table(
  "learning_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    status: learningStatus("status").notNull().default("planned"),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    /** year | month | day | time (NULL = time); see lib/reading-date. */
    startedPrecision: text("started_precision"),
    completedPrecision: text("completed_precision"),
    /** private | public — public items show on the user's profile (if it is public). */
    visibility: text("visibility").notNull().default("private"),
    /** The book's text (PDF) may be read by those who see this public item. */
    textPublic: boolean("text_public").notNull().default(false),
    /** How many times a public post was sent on (to chats, other apps, a copied link). */
    shares: integer("shares").notNull().default(0),
    rating: smallint("rating"),
    review: text("review"),
    progressCurrent: integer("progress_current"),
    progressTotal: integer("progress_total"),
    progressUnit: progressUnit("progress_unit").notNull().default("pages"),
    lastAccessedAt: ts("last_accessed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("learning_records_user_resource_uq").on(t.userId, t.resourceId),
    index("learning_records_user_status_idx").on(t.userId, t.status),
    check(
      "learning_records_precision_chk",
      sql`coalesce(${t.startedPrecision}, 'time') IN ('year','month','day','time') AND coalesce(${t.completedPrecision}, 'time') IN ('year','month','day','time')`,
    ),
    check("learning_records_rating_chk", sql`${t.rating} IS NULL OR ${t.rating} BETWEEN 1 AND 10`),
    check(
      "learning_records_progress_chk",
      sql`(${t.progressCurrent} IS NULL OR ${t.progressCurrent} >= 0) AND (${t.progressTotal} IS NULL OR ${t.progressTotal} > 0)`,
    ),
  ],
);

export const notes = nodinest.table(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: noteKind("kind").notNull().default("note"),
    title: text("title"),
    // For notes: the note body. For quotes: the user's own commentary.
    body: text("body"),
    // Exact quotation text (quotes only) — never mixed with commentary.
    quoteText: text("quote_text"),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "set null" }),
    // Person the quotation is attributed to; only set explicitly by the user.
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    pageFrom: integer("page_from"),
    pageTo: integer("page_to"),
    location: text("location"),
    timestampSeconds: integer("timestamp_seconds"),
    visibility: visibility("visibility").notNull().default("private"),
    verification: verificationStatus("verification").notNull().default("unverified"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("notes_user_created_idx").on(t.userId, t.createdAt),
    index("notes_resource_idx").on(t.resourceId),
    check(
      "notes_quote_text_chk",
      sql`${t.kind} <> 'quote' OR (${t.quoteText} IS NOT NULL AND length(btrim(${t.quoteText})) > 0)`,
    ),
    check(
      "notes_pages_chk",
      sql`${t.pageTo} IS NULL OR ${t.pageFrom} IS NULL OR ${t.pageTo} >= ${t.pageFrom}`,
    ),
  ],
);

export const noteTags = nodinest.table(
  "note_tags",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.tagId] }), index("note_tags_tag_idx").on(t.tagId)],
);

export const collections = nodinest.table(
  "collections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Seeded default collections carry a key; name NULL = translated default.
    systemKey: text("system_key"),
    name: text("name"),
    description: text("description"),
    // Ranked collections ("Top 10") show items in `position` order as #1, #2…
    ranked: boolean("ranked").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("collections_user_idx").on(t.userId),
    uniqueIndex("collections_user_system_uq").on(t.userId, t.systemKey),
    check("collections_name_chk", sql`${t.name} IS NOT NULL OR ${t.systemKey} IS NOT NULL`),
  ],
);

export const collectionItems = nodinest.table(
  "collection_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "cascade" }),
    noteId: uuid("note_id").references(() => notes.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    addedAt: createdAt(),
  },
  (t) => [
    check("collection_items_one_target_chk", sql`num_nonnulls(${t.resourceId}, ${t.noteId}) = 1`),
    uniqueIndex("collection_items_resource_uq").on(t.collectionId, t.resourceId),
    uniqueIndex("collection_items_note_uq").on(t.collectionId, t.noteId),
  ],
);

export const goals = nodinest.table(
  "goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    metric: goalMetric("metric").notNull(),
    period: goalPeriod("period").notNull(),
    target: integer("target").notNull(),
    resourceType: resourceType("resource_type"),
    status: goalStatus("status").notNull().default("active"),
    note: text("note"),
    /** Sport, ilm, til… (lib/plan-icons.ts GOAL_KINDS). */
    kind: text("kind"),
    /** The deadline: at this day the user is asked if it was reached. */
    dueOn: date("due_on"),
    /** After the deadline: not reached. */
    missed: boolean("missed").notNull().default(false),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("goals_user_idx").on(t.userId), check("goals_target_chk", sql`${t.target} > 0`)],
);

/** What a goal consists of (checked off one by one). */
export const goalSteps = nodinest.table(
  "goal_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** What exactly (e.g. "Listening 9 gacha çiqariş"). */
    note: text("note"),
    done: boolean("done").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("goal_steps_goal_idx").on(t.goalId)],
);

/**
 * Röznoma: the things a user does regularly (every day, on some weekdays, or
 * once on a day) — a name, how much ("20 bet", "10 daqiqa"), an optional time
 * with an alarm, and their place in the day's list.
 */
export const routines = nodinest.table(
  "routines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    amount: text("amount"),
    /** Ikonka nomi (lib/plan-icons.ts). */
    icon: text("icon"),
    /** A short description ("turib, tahorat olib, bomdod o'qish"). */
    note: text("note"),
    /** A sub-item of another routine (Qazo → Asr, Shom…). */
    parentId: uuid("parent_id"),
    /** "HH:MM" in the user's time zone, or NULL (any time of the day). */
    time: text("time"),
    endTime: text("end_time"),
    /** Goes into the year's Röznoma book when done (only if asked for). */
    inJournal: boolean("in_journal").notNull().default(false),
    /** Alarm sound: a built-in name or `file:<id>` (the user's own). */
    sound: text("sound"),
    /** Optional period when it applies. */
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    repeat: routineRepeat("repeat").notNull().default("daily"),
    /** Weekly: 1 = Monday … 7 = Sunday. */
    weekdays: integer("weekdays")
      .array()
      .notNull()
      .default(sql`'{}'::int[]`),
    /** Once: the day it is for. */
    onDay: date("on_day"),
    position: integer("position").notNull().default(0),
    alarm: boolean("alarm").notNull().default(true),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("routines_user_idx").on(t.userId)],
);

/** A routine checked off on a day (with an optional "how much": "35%", "1 ta"). */
export const routineChecks = nodinest.table(
  "routine_checks",
  {
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    note: text("note"),
    /** done | partial (value = how much of the amount) | skipped (note = why). */
    status: text("status").notNull().default("done"),
    value: real("value"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.routineId, t.day] }),
    index("routine_checks_user_day_idx").on(t.userId, t.day),
  ],
);

/** The day's page in the Röznoma: motto, title, story, highlights and the conclusion. */
export const dayLogs = nodinest.table(
  "day_logs",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    motto: text("motto"),
    title: text("title"),
    story: text("story"),
    highlights: text("highlights")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lesson: text("lesson"),
    productiveMinutes: integer("productive_minutes"),
    /** Better than yesterday? NULL = not answered. */
    better: boolean("better"),
    /** Got up / went to bed ("HH:MM"): productive time is a share of these hours. */
    wokeAt: text("woke_at"),
    sleptAt: text("slept_at"),
    /** The day told aloud: recordings, kept as sound; `text` once turned into the story. */
    audio: jsonb("audio")
      .$type<{ fileId: string; name: string; seconds: number; text?: boolean }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** Plans: scheduled learning activities. */
export const plans = nodinest.table(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "set null" }),
    startOn: date("start_on"),
    endOn: date("end_on"),
    done: boolean("done").notNull().default(false),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("plans_user_date_idx").on(t.userId, t.startOn)],
);

/**
 * Taqriz: the user's free-form write-up of a resource — one document per
 * (user, resource). Headings ("boblar") are optional and form the outline.
 * `doc` is a ProseMirror/Tiptap JSON tree (validated server-side);
 * `plain` is its text (search, AI, word count).
 */
export const writeups = nodinest.table(
  "writeups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    doc: jsonb("doc").notNull(),
    /** Shown on the owner's public card. Private until they choose. */
    isPublic: boolean("is_public").notNull().default(false),
    plain: text("plain").notNull().default(""),
    words: integer("words").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("writeups_user_resource_uq").on(t.userId, t.resourceId)],
);

/**
 * The user's own books ("Kitob yozish"): a resource of type book whose text is
 * the user's write-up document (chapters = headings), with a template and an
 * optional word goal. Kept out of the Darsxona lists. Owner only (RLS).
 */
export const ownBooks = nodinest.table(
  "own_books",
  {
    resourceId: uuid("resource_id")
      .primaryKey()
      .references(() => resources.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    template: text("template").notNull().default("blank"),
    goalWords: integer("goal_words"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("own_books_user_idx").on(t.userId, t.updatedAt)],
);

/** Messages to the admin ("Takliflar" → "Adminga yozish"). */
export const feedback = nodinest.table(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** NULL for a message sent to the bot by someone without an account. */
    userId: uuid("user_id").references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    contact: text("contact"),
    /** site | bot */
    source: text("source").notNull().default("site"),
    tgId: bigint("tg_id", { mode: "number" }),
    /** The admin's answer (shown in Takliflar and sent by the bot). */
    reply: text("reply"),
    repliedAt: ts("replied_at"),
    /** new | read | done */
    status: text("status").notNull().default("new"),
    adminNote: text("admin_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("feedback_status_created_idx").on(t.status, t.createdAt),
    check("feedback_status_chk", sql`${t.status} IN ('new', 'read', 'done')`),
  ],
);

/**
 * Study cards (question → answer) for memorising, scheduled by spaced
 * repetition (SM-2 style: ease, interval, due date). Made by the AI from the
 * user's material or by hand; private to the owner (RLS).
 */
export const studyCards = nodinest.table(
  "study_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "set null" }),
    deck: text("deck").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    explanation: text("explanation"),
    /** Where the answer is found: "p. 12", "12:30", "taqriz", a quote… */
    source: text("source"),
    /** recall | understanding | application | quote */
    kind: text("kind").notNull().default("recall"),
    ease: real("ease").notNull().default(2.5),
    intervalDays: real("interval_days").notNull().default(0),
    reps: integer("reps").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    dueAt: ts("due_at").notNull().defaultNow(),
    lastReviewedAt: ts("last_reviewed_at"),
    suspended: boolean("suspended").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("study_cards_user_due_idx").on(t.userId, t.dueAt),
    index("study_cards_user_deck_idx").on(t.userId, t.deck),
  ],
);

/**
 * Where the user stopped, per resource: the second of its video / audio and the
 * place in the taqriz (position + a text anchor that survives edits). Synced
 * to the account, so another device or a new sign-in continues from there.
 */
export const resumePoints = nodinest.table(
  "resume_points",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    /** DockSource of what was playing (validated). */
    media: jsonb("media"),
    mediaSeconds: integer("media_seconds"),
    docPos: integer("doc_pos"),
    docAnchor: text("doc_anchor"),
    /** Which page was open last: "taqriz" | "resource". */
    place: text("place").notNull().default("taqriz"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.resourceId] }),
    index("resume_points_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

/**
 * A full transcript / konspekt of a resource's video or audio, made by the AI
 * segment by segment (resumable). `brief` is the AI's study of the whole
 * recording (topic, speakers, spelling of names and terms, outline) that every
 * segment is written with. Private to its owner (RLS).
 */
export const transcripts = nodinest.table(
  "transcripts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    /** { kind: "youtube", id } | { kind: "file", fileId } */
    source: jsonb("source").notNull(),
    mode: text("mode").notNull(),
    deep: boolean("deep").notNull().default(true),
    durationSeconds: integer("duration_seconds").notNull(),
    brief: jsonb("brief"),
    /** [{ from, to, text }] in order. */
    segments: jsonb("segments").notNull().default([]),
    /** Final text (Markdown) once every segment is written. */
    text: text("text"),
    /** A konspekt is made for every this many seconds (60 | 300 | 600); NULL = none (old rows). */
    intervalSeconds: integer("interval_seconds"),
    /** [{ from, to, notes }]: the konspekt of each finished interval, in order. */
    parts: jsonb("parts").notNull().default([]),
    status: text("status").notNull().default("running"),
    error: text("error"),
    geminiFile: text("gemini_file"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("transcripts_user_resource_idx").on(t.userId, t.resourceId),
    check("transcripts_mode_chk", sql`${t.mode} IN ('transcript', 'notes')`),
    check("transcripts_status_chk", sql`${t.status} IN ('running', 'done', 'error')`),
  ],
);

/** Where the full text of a resource comes from (the user's PDF or a reading link). */
export const bookTextSources = nodinest.table(
  "book_text_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    kind: textSourceKind("kind").notNull(),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "cascade" }),
    url: text("url"),
    status: textSourceStatus("status").notNull().default("pending"),
    pages: integer("pages"),
    error: text("error"),
    /** The PDF's own bookmarks: [{ title, page, level }]. */
    outline: jsonb("outline"),
    /** Chapters found once for the whole book (reader + audiobook): [{ title, page, at }]. */
    chapters: jsonb("chapters"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("book_text_sources_user_resource_idx").on(t.userId, t.resourceId)],
);

/** Extracted text, one row per page (searchable; private to the owner). */
export const bookPages = nodinest.table(
  "book_pages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => bookTextSources.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    page: integer("page").notNull(),
    content: text("content").notNull(),
    /** The page laid out for reading (lib/book-blocks.ts); empty until it is done. */
    formatted: jsonb("formatted").$type<BookBlock[]>(),
  },
  (t) => [
    index("book_pages_source_page_idx").on(t.sourceId, t.page),
    index("book_pages_user_resource_idx").on(t.userId, t.resourceId),
  ],
);

// ─── 4. Collaboration, audit, AI, ops ───────────────────────────────────────
export const suggestions = nodinest.table(
  "suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    operation: suggestionOp("operation").notNull(),
    targetType: suggestionTarget("target_type").notNull(),
    targetId: uuid("target_id"),
    payload: jsonb("payload").notNull().default({}),
    baseSnapshot: jsonb("base_snapshot"),
    explanation: text("explanation"),
    sourceUrls: text("source_urls")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: suggestionStatus("status").notNull().default("pending"),
    reviewNote: text("review_note"),
    reviewerId: uuid("reviewer_id").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),
    appliedTargetId: uuid("applied_target_id"),
    origin: text("origin").notNull().default("manual"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("suggestions_status_idx").on(t.status, t.createdAt),
    index("suggestions_user_idx").on(t.userId),
    check("suggestions_target_chk", sql`${t.operation} = 'create' OR ${t.targetId} IS NOT NULL`),
  ],
);

export const auditLogs = nodinest.table(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: uuid("actor_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    meta: jsonb("meta"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_created_idx").on(t.createdAt),
    index("audit_entity_idx").on(t.entityType, t.entityId),
  ],
);

export const aiConversations = nodinest.table(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ai_conversations_user_idx").on(t.userId, t.updatedAt)],
);

export const aiMessages = nodinest.table(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: aiMessageRole("role").notNull(),
    content: text("content").notNull(),
    // Structured trace of tool calls made while producing this message.
    toolTrace: jsonb("tool_trace"),
    createdAt: createdAt(),
  },
  (t) => [index("ai_messages_conv_idx").on(t.conversationId, t.createdAt)],
);

export const aiActions = nodinest.table(
  "ai_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => aiConversations.id, {
      onDelete: "cascade",
    }),
    tool: text("tool").notNull(),
    args: jsonb("args").notNull(),
    status: aiActionStatus("status").notNull().default("proposed"),
    result: jsonb("result"),
    error: text("error"),
    createdAt: createdAt(),
    decidedAt: ts("decided_at"),
  },
  (t) => [index("ai_actions_user_idx").on(t.userId, t.createdAt)],
);

/** Cache for non-sensitive, shareable results (e.g. public URL metadata). */
export const aiCache = nodinest.table("ai_cache", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

export const appSettings = nodinest.table("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => user.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/** Fixed-window counters for per-user rate limiting (no Redis needed). */
export const rateLimits = nodinest.table(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export type User = typeof user.$inferSelect;
export type Person = typeof people.$inferSelect;
export type Resource = typeof resources.$inferSelect;
export type LearningRecord = typeof learningRecords.$inferSelect;
export type Note = typeof notes.$inferSelect;
export type Collection = typeof collections.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type Plan = typeof plans.$inferSelect;
export type Suggestion = typeof suggestions.$inferSelect;
export type Category = typeof categories.$inferSelect;

/**
 * Mac app sign-in hand-off: after Google sign-in in the system browser sheet,
 * a one-time code (stored hashed, 2 min) carries the session into the app.
 * Server-only (no policy for the app role).
 */
export const appHandoffs = nodinest.table("app_handoffs", {
  codeHash: text("code_hash").primaryKey(),
  sessionCookie: text("session_cookie").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

/**
 * Audiokitob: a book's PDF read aloud. `analysis` is the AI's deep reading of
 * the whole book (genre, tone, characters with their voices, pronunciation,
 * chapters); `plan` splits the text into segments that are voiced on demand.
 */
export const audiobooks = nodinest.table(
  "audiobooks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    /** The PDF the text came from (scanned pages are read from it). */
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    /** analyzing | ready | failed */
    status: text("status").notNull().default("analyzing"),
    /** Parts already voiced can be heard by others. Private until they choose. */
    isPublic: boolean("is_public").notNull().default(false),
    error: text("error"),
    analysis: jsonb("analysis"),
    plan: jsonb("plan"),
    /** Most pages have no text layer: segments are read from the page images. */
    scanned: boolean("scanned").notNull().default(false),
    /** sha256 of the book's text: the same book of another user reuses the analysis. */
    textHash: text("text_hash"),
    positionIdx: integer("position_idx").notNull().default(0),
    positionSec: real("position_sec").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("audiobooks_user_resource_uq").on(t.userId, t.resourceId),
    index("audiobooks_text_hash_idx").on(t.textHash),
  ],
);

/** The voiced script of one segment (who says what), kept so replays only cost speech. */
export const audiobookScripts = nodinest.table(
  "audiobook_scripts",
  {
    audiobookId: uuid("audiobook_id")
      .notNull()
      .references(() => audiobooks.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    script: jsonb("script").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.audiobookId, t.idx] })],
);

/**
 * "Continue with Telegram" by the bot: the site makes a one-time code, the user
 * presses Start in @bot with it, the webhook approves it, the waiting page signs in.
 */
export const telegramLogins = nodinest.table("telegram_logins", {
  codeHash: text("code_hash").primaryKey(),
  /** Hash of the httpOnly cookie of the browser that asked: only it can sign in. */
  browserHash: text("browser_hash").notNull(),
  /** Shown in the bot so the person sees which device asks to sign in. */
  device: text("device"),
  tgUser: jsonb("tg_user"),
  approvedAt: ts("approved_at"),
  usedAt: ts("used_at"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
});

/** People who started the bot (for answers and announcements). */
export const botUsers = nodinest.table(
  "bot_users",
  {
    tgId: bigint("tg_id", { mode: "number" }).primaryKey(),
    username: text("username"),
    firstName: text("first_name"),
    language: text("language"),
    userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
    /** The bot is waiting for this person's suggestion text. */
    awaiting: text("awaiting"),
    blocked: boolean("blocked").notNull().default(false),
    startedAt: createdAt(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  },
  (t) => [index("bot_users_user_idx").on(t.userId)],
);

/** Channel posts the admin can answer by replying to them. */
export const tgPosts = nodinest.table("tg_posts", {
  messageId: bigint("message_id", { mode: "number" }).primaryKey(),
  kind: text("kind").notNull(),
  feedbackId: uuid("feedback_id").references(() => feedback.id, { onDelete: "cascade" }),
  tgId: bigint("tg_id", { mode: "number" }),
  createdAt: createdAt(),
});

/**
 * Premium payments: the user transfers to the admin's card / Payme / Click
 * and sends this request; the admin confirms it (site or Telegram channel).
 */
export const payments = nodinest.table(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Amount in so‘m as the user states it. */
    amount: integer("amount").notNull(),
    months: integer("months").notNull().default(1),
    /** card | payme | click */
    method: text("method").notNull(),
    note: text("note"),
    receiptFileId: uuid("receipt_file_id").references(() => files.id, { onDelete: "set null" }),
    /** pending | approved | rejected */
    status: text("status").notNull().default("pending"),
    decidedAt: ts("decided_at"),
    decidedBy: text("decided_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("payments_status_idx").on(t.status, t.createdAt),
    index("payments_user_idx").on(t.userId),
    check("payments_status_chk", sql`${t.status} IN ('pending', 'approved', 'rejected')`),
    check("payments_method_chk", sql`${t.method} IN ('card', 'visa', 'payme', 'click', 'uzum')`),
  ],
);

/**
 * What the AI companion remembers about a user from their talks (interests,
 * level, way of speaking, goals, facts they told). Server-only (no policy):
 * read by the AI for this user, and by the superadmin's insights page.
 */
export const aiMemory = nodinest.table("ai_memory", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  memory: jsonb("memory").notNull(),
  /** Talk turns since the memory was last updated. */
  pending: integer("pending").notNull().default(0),
  updatedAt: updatedAt(),
});

/** Waiting for a private profile's owner to say yes. */
export const followRequests = nodinest.table(
  "follow_requests",
  {
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    targetId: uuid("target_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.requesterId, t.targetId] }),
    index("follow_requests_target_idx").on(t.targetId),
  ],
);

/** The notification centre: one row per thing to tell a person. */
export const notifications = nodinest.table(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    actorId: uuid("actor_id").references(() => user.id, { onDelete: "set null" }),
    /** Free text: a title (goal, source) or the announcement itself. */
    body: text("body"),
    href: text("href"),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

/** Who follows whom (a teacher follows students, friends follow each other). */
export const follows = nodinest.table(
  "follows",
  {
    followerId: uuid("follower_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followeeId] }),
    index("follows_followee_idx").on(t.followeeId),
    check("follows_not_self", sql`${t.followerId} <> ${t.followeeId}`),
  ],
);

/**
 * Voiced audiobook parts, by content (script lines + voices + pipeline version):
 * made once, then served to everyone with the same book. MP3 in the Telegram store.
 */
export const audioCache = nodinest.table("audio_cache", {
  key: text("key").primaryKey(),
  tgParts: jsonb("tg_parts").notNull(),
  seconds: real("seconds").notNull(),
  marks: jsonb("marks"),
  createdAt: createdAt(),
});

/** Short voice samples ("Listen" next to a voice), made once per voice + text. */
export const voiceSamples = nodinest.table("voice_samples", {
  key: text("key").primaryKey(),
  mp3: text("mp3_base64").notNull(),
  createdAt: createdAt(),
});

/** A conversation between two people: one row per pair (a_id < b_id). */
export const dmThreads = nodinest.table(
  "dm_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    aId: uuid("a_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    bId: uuid("b_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Until when each side has read. */
    aReadAt: ts("a_read_at"),
    bReadAt: ts("b_read_at"),
    /** Each side's "clear the chat": older messages are hidden for them. */
    aClearedAt: ts("a_cleared_at"),
    bClearedAt: ts("b_cleared_at"),
    lastAt: ts("last_at").notNull().defaultNow(),
    /** The last time anyone reacted (or took a reaction back): the poll's cue. */
    reactedAt: ts("reacted_at"),
    /** The message pinned at the top of the talk (either side may pin). */
    pinnedId: uuid("pinned_id"),
    /** When the pin changed: the poll's cue. */
    pinnedAt: ts("pinned_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("dm_threads_pair_uq").on(t.aId, t.bId),
    index("dm_threads_a_idx").on(t.aId, t.lastAt),
    index("dm_threads_b_idx").on(t.bId, t.lastAt),
    check("dm_threads_order", sql`${t.aId} < ${t.bId}`),
  ],
);

/** One message: text, a file (photo, voice, video, PDF) and / or a shared item. */
export const dmMessages = nodinest.table(
  "dm_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => dmThreads.id, { onDelete: "cascade" }),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    resourceId: uuid("resource_id").references(() => resources.id, { onDelete: "set null" }),
    replyToId: uuid("reply_to_id"),
    /** A GIF ({gif}) or a voice message's shape ({wave, seconds}). */
    meta: jsonb("meta"),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("dm_messages_thread_idx").on(t.threadId, t.createdAt),
    index("dm_messages_file_idx").on(t.fileId),
    check("dm_messages_body_len", sql`char_length(${t.body}) <= 4000`),
  ],
);

/** One reaction per person per message (an emoji), like Telegram's. */
export const dmReactions = nodinest.table(
  "dm_reactions",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => dmMessages.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => dmThreads.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }),
    index("dm_reactions_thread_idx").on(t.threadId),
    check("dm_reactions_emoji_len", sql`char_length(${t.emoji}) between 1 and 16`),
  ],
);

/** Someone I do not want to hear from: neither side can write to the other. */
export const userBlocks = nodinest.table(
  "user_blocks",
  {
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index("user_blocks_blocked_idx").on(t.blockedId),
  ],
);

/** "Like" on a public post (someone's public library item). */
export const postLikes = nodinest.table(
  "post_likes",
  {
    recordId: uuid("record_id")
      .notNull()
      .references(() => learningRecords.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.recordId, t.userId] }),
    index("post_likes_user_idx").on(t.userId),
    index("post_likes_user_time_idx").on(t.userId, t.createdAt),
  ],
);

/** A comment on a public post: text and / or a GIF. */
export const postComments = nodinest.table(
  "post_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recordId: uuid("record_id")
      .notNull()
      .references(() => learningRecords.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body"),
    gif: jsonb("gif"),
    /** A reply: the top comment of its thread (replies are one level deep, like Instagram). */
    parentId: uuid("parent_id").references((): AnyPgColumn => postComments.id, {
      onDelete: "cascade",
    }),
    /** The comment answered (a reply to a reply names its writer). */
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => postComments.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    deletedAt: ts("deleted_at"),
  },
  (t) => [
    index("post_comments_record_idx").on(t.recordId, t.createdAt),
    index("post_comments_parent_idx").on(t.parentId),
    index("post_comments_user_idx").on(t.userId, t.createdAt),
    check("post_comments_body_len", sql`char_length(${t.body}) <= 1000`),
  ],
);

/** 👍 on a comment (or a reply): one per person. */
export const commentLikes = nodinest.table(
  "comment_likes",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => postComments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.commentId, t.userId] }),
    index("comment_likes_user_idx").on(t.userId, t.createdAt),
  ],
);

/** How far a long job has come (an audiobook part being voiced), read by the page that waits. */
export const jobProgress = nodinest.table("job_progress", {
  key: text("key").primaryKey(),
  done: integer("done").notNull().default(0),
  total: integer("total").notNull().default(0),
  /** A background job's state: running | cancelling | cancelled | done | failed (NULL: a plain counter). */
  state: text("state"),
  /** What the person sees about it (e.g. the deck's name). */
  label: text("label"),
  /** The job's answer, or its error code. */
  result: jsonb("result"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** A browser's Web Push address for a person (new messages reach a closed tab). */
export const pushSubscriptions = nodinest.table(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);
