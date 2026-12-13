CREATE TABLE "platform_data_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"kind" text NOT NULL,
	"platform_user_hash" text NOT NULL,
	"confirmation_code" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"accounts" integer DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "platform_data_requests_kind_check" CHECK ("platform_data_requests"."kind" in ('deletion', 'deauthorize')),
	CONSTRAINT "platform_data_requests_status_check" CHECK ("platform_data_requests"."status" in ('received', 'done'))
);
--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "platform_user_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_data_requests_code_key" ON "platform_data_requests" USING btree ("confirmation_code");--> statement-breakpoint
CREATE INDEX "social_accounts_platform_user_idx" ON "social_accounts" USING btree ("platform","platform_user_id") WHERE platform_user_id is not null;