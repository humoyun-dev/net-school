CREATE TABLE "central_link" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"hub_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"audit_cursor_at" timestamp with time zone,
	"audit_cursor_id" uuid,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "central_link_single_row" CHECK ("central_link"."id" = 1)
);
