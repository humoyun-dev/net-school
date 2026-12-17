ALTER TABLE "mesh_bindings" ALTER COLUMN "bound_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chromeos_enrollment_tokens" ADD COLUMN "platform" text DEFAULT 'chromeos' NOT NULL;--> statement-breakpoint
ALTER TABLE "chromeos_enrollment_tokens" ADD CONSTRAINT "chromeos_tokens_platform" CHECK ("chromeos_enrollment_tokens"."platform" in ('chromeos', 'windows'));