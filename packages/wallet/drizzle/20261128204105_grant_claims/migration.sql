CREATE TABLE "grant_campaigns" (
	"network" text,
	"testnetEpoch" text,
	"id" text,
	"pausedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grant_campaigns_pkey" PRIMARY KEY("network","testnetEpoch","id")
);
--> statement-breakpoint
CREATE TABLE "grant_claims" (
	"id" uuid PRIMARY KEY,
	"network" text NOT NULL,
	"testnetEpoch" text NOT NULL,
	"campaign" text NOT NULL,
	"wallet" text NOT NULL,
	"treasury" text NOT NULL,
	"amount" bigint NOT NULL,
	"status" text NOT NULL,
	"envelope" text NOT NULL,
	"hash" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"replacements" integer DEFAULT 0 NOT NULL,
	"failure" text,
	"concludedAt" timestamp with time zone,
	"sweepCheckedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grant_claims_positive_amount" CHECK ("amount" > 0),
	CONSTRAINT "grant_claims_concluded" CHECK (("status" = 'pending') = ("concludedAt" is null)),
	CONSTRAINT "grant_claims_released_failure" CHECK (("status" = 'released') = ("failure" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "grant_claims_one_per_wallet" ON "grant_claims" ("network","testnetEpoch","campaign","wallet") WHERE "status" <> 'released';--> statement-breakpoint
CREATE INDEX "grant_claims_campaign_status" ON "grant_claims" ("network","testnetEpoch","campaign","status");--> statement-breakpoint
CREATE INDEX "grant_claims_hash" ON "grant_claims" ("hash");--> statement-breakpoint
CREATE INDEX "grant_claims_wallet_settled" ON "grant_claims" ("wallet","concludedAt") WHERE "status" = 'settled';--> statement-breakpoint
ALTER TABLE "grant_claims" ADD CONSTRAINT "grant_claims_wallet_wallets_address_fkey" FOREIGN KEY ("wallet") REFERENCES "wallets"("address");