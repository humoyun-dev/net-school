CREATE TABLE "lesson_recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "lesson_recordings_status" CHECK ("lesson_recordings"."status" in ('pending', 'ready'))
);
--> statement-breakpoint
ALTER TABLE "lesson_recordings" ADD CONSTRAINT "lesson_recordings_lesson_fk" FOREIGN KEY ("organization_id","lesson_id") REFERENCES "public"."lessons"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_recordings_segment" ON "lesson_recordings" USING btree ("lesson_id","device_id","seq");--> statement-breakpoint
CREATE INDEX "lesson_recordings_org" ON "lesson_recordings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lesson_recordings_created" ON "lesson_recordings" USING btree ("created_at");