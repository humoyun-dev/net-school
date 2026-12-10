CREATE TABLE "chromeos_enrollment_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"room_id" uuid,
	"token_hash" "bytea" NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "chromeos_enrollment_tokens_token_hash" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "machine_id" text;--> statement-breakpoint
ALTER TABLE "chromeos_enrollment_tokens" ADD CONSTRAINT "chromeos_tokens_site_fk" FOREIGN KEY ("organization_id","site_id") REFERENCES "public"."sites"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chromeos_enrollment_tokens" ADD CONSTRAINT "chromeos_tokens_room_fk" FOREIGN KEY ("site_id","room_id") REFERENCES "public"."rooms"("site_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chromeos_enrollment_tokens" ADD CONSTRAINT "chromeos_tokens_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chromeos_tokens_site_created" ON "chromeos_enrollment_tokens" USING btree ("site_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "devices_site_machine_active" ON "devices" USING btree ("site_id","machine_id") WHERE "devices"."machine_id" is not null and "devices"."retired_at" is null;