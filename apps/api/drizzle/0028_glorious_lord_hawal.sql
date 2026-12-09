CREATE TABLE "campus_action_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"code" text,
	"summary" jsonb NOT NULL,
	"local_ref" uuid,
	"reported_at" timestamp with time zone,
	CONSTRAINT "campus_action_receipts_status" CHECK ("campus_action_receipts"."status" in ('running', 'done', 'failed', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "central_link" ADD COLUMN "service_user_id" uuid;--> statement-breakpoint
ALTER TABLE "campus_action_receipts" ADD CONSTRAINT "campus_action_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;