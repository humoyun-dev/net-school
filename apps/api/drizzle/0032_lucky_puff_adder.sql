ALTER TABLE "chromeos_enrollment_tokens" ADD COLUMN "max_devices" integer;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "chromeos_token_id" uuid;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_chromeos_token_id_chromeos_enrollment_tokens_id_fk" FOREIGN KEY ("chromeos_token_id") REFERENCES "public"."chromeos_enrollment_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "devices_chromeos_token" ON "devices" USING btree ("chromeos_token_id");