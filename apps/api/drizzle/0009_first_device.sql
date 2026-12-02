CREATE TABLE "device_trust_bootstrap" (
	"user_id" text PRIMARY KEY NOT NULL,
	"first_device_id" uuid
);
--> statement-breakpoint
ALTER TABLE "device_trust_bootstrap" ADD CONSTRAINT "device_trust_bootstrap_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Deleted device registrations cannot be reconstructed for existing accounts.
INSERT INTO "device_trust_bootstrap" ("user_id", "first_device_id")
SELECT owner.id, (SELECT d.id FROM device d WHERE d.user_id = owner.id
  ORDER BY d.created_at, d.id LIMIT 1) FROM "user" owner;
