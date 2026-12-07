CREATE TABLE "software_action_targets" (
	"action_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"batch" integer,
	"status" text NOT NULL,
	"code" text,
	"reboot_required" boolean DEFAULT false NOT NULL,
	"released_at" timestamp with time zone,
	"fetched_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "software_action_targets_pk" PRIMARY KEY("action_id","device_id"),
	CONSTRAINT "software_action_targets_status" CHECK ("software_action_targets"."status" in ('queued', 'pending', 'done', 'failed', 'expired', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "software_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"type" text NOT NULL,
	"scope" jsonb NOT NULL,
	"site_ids" jsonb NOT NULL,
	"batch_size" integer NOT NULL,
	"status" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "software_actions_type" CHECK ("software_actions"."type" in ('install', 'uninstall')),
	CONSTRAINT "software_actions_status" CHECK ("software_actions"."status" in ('running', 'paused', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "software_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "software_packages_org_id" UNIQUE("organization_id","id")
);
--> statement-breakpoint
ALTER TABLE "software_action_targets" ADD CONSTRAINT "software_action_targets_action_fk" FOREIGN KEY ("action_id") REFERENCES "public"."software_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "software_action_targets" ADD CONSTRAINT "software_action_targets_device_fk" FOREIGN KEY ("site_id","device_id") REFERENCES "public"."devices"("site_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "software_actions" ADD CONSTRAINT "software_actions_package_fk" FOREIGN KEY ("organization_id","package_id") REFERENCES "public"."software_packages"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "software_actions" ADD CONSTRAINT "software_actions_requester_fk" FOREIGN KEY ("organization_id","requested_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "software_packages" ADD CONSTRAINT "software_packages_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "software_action_targets_pending" ON "software_action_targets" USING btree ("device_id") WHERE "software_action_targets"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "software_actions_org_created" ON "software_actions" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "software_packages_live_sha" ON "software_packages" USING btree ("organization_id","sha256") WHERE "software_packages"."retired_at" is null;