CREATE TABLE "lesson_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"device_id" uuid,
	"name" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "lesson_files_kind" CHECK ("lesson_files"."kind" in ('material', 'submission')),
	CONSTRAINT "lesson_files_status" CHECK ("lesson_files"."status" in ('pending', 'ready'))
);
--> statement-breakpoint
ALTER TABLE "commands" DROP CONSTRAINT "commands_type";--> statement-breakpoint
ALTER TABLE "lesson_files" ADD CONSTRAINT "lesson_files_lesson_fk" FOREIGN KEY ("organization_id","lesson_id") REFERENCES "public"."lessons"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_files_lesson" ON "lesson_files" USING btree ("lesson_id","created_at");--> statement-breakpoint
CREATE INDEX "lesson_files_org" ON "lesson_files" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lesson_files_created" ON "lesson_files" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "commands" ADD CONSTRAINT "commands_type" CHECK ("commands"."type" in ('message.show', 'overlay.lock', 'overlay.unlock', 'file.deliver'));