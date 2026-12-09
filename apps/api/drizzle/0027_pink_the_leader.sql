CREATE TABLE "campus_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"hub_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"status" text NOT NULL,
	"result" jsonb,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "campus_actions_kind" CHECK ("campus_actions"."kind" in ('power', 'baseline')),
	CONSTRAINT "campus_actions_status" CHECK ("campus_actions"."status" in ('pending', 'delivered', 'done', 'failed', 'rejected', 'expired', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "campus_actions" ADD CONSTRAINT "campus_actions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campus_actions" ADD CONSTRAINT "campus_actions_hub_id_campus_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."campus_hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campus_actions" ADD CONSTRAINT "campus_actions_requester_fk" FOREIGN KEY ("organization_id","requested_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campus_actions_hub_created" ON "campus_actions" USING btree ("hub_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campus_actions_open" ON "campus_actions" USING btree ("hub_id","created_at","id") WHERE "campus_actions"."status" in ('pending', 'delivered');