ALTER TABLE "nodinest"."job_progress" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "nodinest"."job_progress" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "nodinest"."job_progress" ADD COLUMN "result" jsonb;