CREATE TABLE "account_action_targets" (
	"action_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_action_targets_pk" PRIMARY KEY("action_id","device_id"),
	CONSTRAINT "account_action_targets_status" CHECK ("account_action_targets"."status" in ('pending', 'done', 'failed', 'expired')),
	CONSTRAINT "account_action_targets_reason" CHECK ("account_action_targets"."reason" is null or ("account_action_targets"."reason" = 'no_helper' and "account_action_targets"."status" = 'failed'))
);
--> statement-breakpoint
CREATE TABLE "account_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"type" text NOT NULL,
	"accounts" jsonb NOT NULL,
	"scope" jsonb NOT NULL,
	"site_ids" jsonb NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_actions_type" CHECK ("account_actions"."type" in ('demote', 'restore'))
);
--> statement-breakpoint
ALTER TABLE "account_action_targets" ADD CONSTRAINT "account_action_targets_action_fk" FOREIGN KEY ("action_id") REFERENCES "public"."account_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_action_targets" ADD CONSTRAINT "account_action_targets_device_fk" FOREIGN KEY ("site_id","device_id") REFERENCES "public"."devices"("site_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_actions" ADD CONSTRAINT "account_actions_requester_fk" FOREIGN KEY ("organization_id","requested_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_action_targets_pending" ON "account_action_targets" USING btree ("device_id") WHERE "account_action_targets"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "account_actions_org_created" ON "account_actions" USING btree ("organization_id","created_at" DESC NULLS LAST);