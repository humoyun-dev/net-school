ALTER TABLE "lesson_recordings" ALTER COLUMN "lesson_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_recordings_device_segment" ON "lesson_recordings" USING btree ("device_id","seq") WHERE "lesson_recordings"."lesson_id" is null;--> statement-breakpoint
CREATE INDEX "lesson_recordings_device_time" ON "lesson_recordings" USING btree ("device_id","started_at");