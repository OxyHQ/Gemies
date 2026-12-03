-- oxy:deploy-phase=pre
CREATE TABLE "mobile_device_actions" (
	"id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"capability" text NOT NULL,
	"input" jsonb NOT NULL,
	"claimed_at" timestamp with time zone,
	"ok" boolean,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "mobile_device_action_capability" CHECK ("mobile_device_actions"."capability" in ('contacts', 'calls', 'location', 'messages', 'calendar'))
);
--> statement-breakpoint
CREATE TABLE "mobile_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"key_hash" text NOT NULL,
	"name" text NOT NULL,
	"model" text NOT NULL,
	"os" text NOT NULL,
	"agent_ids" text[] DEFAULT '{}' NOT NULL,
	"capabilities" text[] DEFAULT '{}' NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_device_actions" ADD CONSTRAINT "mobile_device_actions_device_id_mobile_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."mobile_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mobile_device_actions_queue_idx" ON "mobile_device_actions" USING btree ("device_id","claimed_at","created_at");--> statement-breakpoint
CREATE INDEX "mobile_device_actions_expiry_idx" ON "mobile_device_actions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "mobile_devices_owner_idx" ON "mobile_devices" USING btree ("owner_id");