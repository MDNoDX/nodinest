ALTER TABLE "nodinest"."transcripts" ADD COLUMN "interval_seconds" integer;--> statement-breakpoint
ALTER TABLE "nodinest"."transcripts" ADD COLUMN "parts" jsonb DEFAULT '[]'::jsonb NOT NULL;