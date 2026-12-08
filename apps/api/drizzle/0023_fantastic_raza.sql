CREATE TABLE "app_block_suspension_devices" (
	"suspension_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	CONSTRAINT "app_block_suspension_devices_pk" PRIMARY KEY("suspension_id","device_id")
);
--> statement-breakpoint
CREATE TABLE "app_block_suspensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"scope" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"expiry_audited_at" timestamp with time zone,
	CONSTRAINT "app_block_suspensions_site_id" UNIQUE("site_id","id")
);
--> statement-breakpoint
ALTER TABLE "app_block_suspension_devices" ADD CONSTRAINT "app_block_suspension_devices_suspension_fk" FOREIGN KEY ("site_id","suspension_id") REFERENCES "public"."app_block_suspensions"("site_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_block_suspension_devices" ADD CONSTRAINT "app_block_suspension_devices_device_fk" FOREIGN KEY ("site_id","device_id") REFERENCES "public"."devices"("site_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_block_suspensions" ADD CONSTRAINT "app_block_suspensions_site_fk" FOREIGN KEY ("organization_id","site_id") REFERENCES "public"."sites"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_block_suspensions" ADD CONSTRAINT "app_block_suspensions_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_block_suspension_devices_device" ON "app_block_suspension_devices" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "app_block_suspensions_site_ends" ON "app_block_suspensions" USING btree ("site_id","ends_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "app_block_suspensions_unaudited" ON "app_block_suspensions" USING btree ("ends_at") WHERE "app_block_suspensions"."cancelled_at" is null and "app_block_suspensions"."expiry_audited_at" is null;