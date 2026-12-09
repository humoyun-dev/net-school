CREATE TABLE "campus_audit_events" (
	"hub_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"site_id" uuid,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"result" text NOT NULL,
	"correlation_id" text NOT NULL,
	"details" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "campus_audit_events_hub_id_id_pk" PRIMARY KEY("hub_id","id"),
	CONSTRAINT "campus_audit_events_result" CHECK ("campus_audit_events"."result" in ('allowed', 'denied', 'failed', 'succeeded'))
);
--> statement-breakpoint
CREATE TABLE "campus_sites" (
	"site_id" uuid PRIMARY KEY NOT NULL,
	"hub_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campus_audit_events" ADD CONSTRAINT "campus_audit_events_hub_id_campus_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."campus_hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campus_audit_events" ADD CONSTRAINT "campus_audit_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campus_sites" ADD CONSTRAINT "campus_sites_hub_id_campus_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."campus_hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campus_sites" ADD CONSTRAINT "campus_sites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campus_audit_events_hub_at" ON "campus_audit_events" USING btree ("hub_id","at" DESC NULLS LAST,"id" DESC NULLS LAST);