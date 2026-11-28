import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const wallets = pgTable("wallets", {
  address: text().primaryKey(),
  status: text({ enum: ["opening", "active", "recovered"] }).notNull(),
  version: integer().notNull().default(0),
  network: text().notNull(),
  testnetEpoch: text().notNull(),
  contractId: text(),
  enrollmentReceiveOrderId: uuid(),
  attemptEnvelope: text(),
  attemptHash: text(),
  attemptExpiresAt: timestamp({ withTimezone: true }),
  sweepCheckedAt: timestamp({ withTimezone: true }),
});

export const usernames = pgTable("usernames", {
  username: text().primaryKey(),
  address: text()
    .notNull()
    .unique()
    .references(() => wallets.address),
  boundAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const transfers = pgTable(
  "transfers",
  {
    id: uuid().primaryKey(),
    sender: text()
      .notNull()
      .references(() => wallets.address),
    recipient: text(),
    destination: text().notNull(),
    order: text().notNull(),
    resolvedRecipient: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    contractId: text(),
    status: text({
      enum: ["proposed", "authorized", "settled", "failed"],
    }).notNull(),
    envelope: text().notNull(),
    hash: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    failure: text({ enum: ["expired", "rejected"] }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),

    balanceId: text(),
    claimableKind: text({ enum: ["paymentLink"] }),
    attemptBalanceIds: text(),
    balanceClosedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("transfers_one_in_flight")
      .on(table.sender, table.network, table.testnetEpoch)
      .where(sql`${table.status} = 'authorized'`),
    index("transfers_open_balances")
      .on(table.balanceId)
      .where(
        sql`${table.balanceId} is not null and ${table.balanceClosedAt} is null`,
      ),
    index("transfers_hash").on(table.hash),
    check("transfers_positive_amount", sql`${table.amount} > 0`),
    check(
      "transfers_signed_has_hash",
      sql`${table.status} = 'proposed' or ${table.hash} is not null`,
    ),
  ],
);

export const assetOrders = pgTable(
  "asset_orders",
  {
    id: uuid().primaryKey(),
    wallet: text().references(() => wallets.address),
    order: text().notNull(),

    enrollmentReceive: boolean().notNull().default(false),
    balanceId: text(),
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    status: text({
      enum: ["proposed", "authorized", "settled", "failed"],
    }).notNull(),
    envelope: text().notNull(),
    hash: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    failure: text({ enum: ["expired", "rejected"] }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("asset_orders_one_in_flight")
      .on(table.wallet, table.network, table.testnetEpoch)
      .where(
        sql`${table.status} = 'authorized' and ${table.wallet} is not null`,
      ),
    index("asset_orders_hash").on(table.hash),
    check(
      "asset_orders_signed_has_hash",
      sql`${table.status} = 'proposed' or ${table.hash} is not null`,
    ),
  ],
);

export const deposits = pgTable(
  "deposits",
  {
    id: uuid().primaryKey().defaultRandom(),
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    eventId: text().notNull(),
    wallet: text()
      .notNull()
      .references(() => wallets.address),
    code: text().notNull(),
    issuer: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    sender: text().notNull(),
    hash: text().notNull(),
    ledger: bigint({ mode: "number" }).notNull(),
    closedAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("deposits_event").on(
      table.network,
      table.testnetEpoch,
      table.eventId,
    ),
    index("deposits_wallet_closed").on(table.wallet, table.closedAt),
    check("deposits_positive_amount", sql`${table.amount} > 0`),
  ],
);

export const depositCursors = pgTable(
  "deposit_cursors",
  {
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    wallet: text()
      .notNull()
      .references(() => wallets.address),
    cursor: text(),
    ledger: bigint({ mode: "number" }),
    scannedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({
      columns: [table.network, table.testnetEpoch, table.wallet],
    }),
    check(
      "deposit_cursors_position",
      sql`(${table.cursor} is null) = (${table.ledger} is null)`,
    ),
  ],
);

export const backups = pgTable("backups", {
  credentialId: text().primaryKey(),
  address: text().notNull(),
  username: text().notNull(),
  publicKey: text().notNull(),
  algorithm: text({ enum: ["ES256", "RS256"] }).notNull(),
  counter: bigint({ mode: "number" }).notNull(),
  iv: text().notNull(),
  ciphertext: text().notNull(),
  enrolledAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const passkeyChallenges = pgTable("passkey_challenges", {
  challenge: text().primaryKey(),
  purpose: text({ enum: ["enrollment", "restore", "session"] }).notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

export const sponsoredFailures = pgTable(
  "sponsored_failures",
  {
    signature: text().primaryKey(),
    signer: text().notNull(),
    landedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index("sponsored_failures_signer").on(table.signer, table.landedAt),
  ],
);

export const paymentRequests = pgTable(
  "payment_requests",
  {
    id: text().primaryKey(),
    requester: text()
      .notNull()
      .references(() => usernames.username),
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    assetId: text().notNull(),
    assetCode: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    note: text(),
    status: text({ enum: ["open", "paid", "cancelled"] }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp({ withTimezone: true }),
    payment: text(),
    paymentExpiresAt: timestamp({ withTimezone: true }),
    paidAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("payment_requests_payment")
      .on(table.payment)
      .where(sql`${table.payment} is not null`),
    index("payment_requests_open")
      .on(table.requester, table.network, table.testnetEpoch, table.createdAt)
      .where(sql`${table.status} = 'open'`),
    check("payment_requests_positive_amount", sql`${table.amount} > 0`),
    check(
      "payment_requests_cancelled_at",
      sql`${table.status} <> 'cancelled' or ${table.cancelledAt} is not null`,
    ),
    check(
      "payment_requests_paid_by_payment",
      sql`${table.status} <> 'paid' or (${table.payment} is not null and ${table.paidAt} is not null)`,
    ),
    check(
      "payment_requests_cancelled_unbound",
      sql`${table.status} <> 'cancelled' or ${table.payment} is null`,
    ),
    check(
      "payment_requests_binding_expires",
      sql`${table.status} <> 'open' or ((${table.payment} is null) = (${table.paymentExpiresAt} is null))`,
    ),
  ],
);

export const externalPayments = pgTable(
  "external_payments",
  {
    reference: text().primaryKey(),
    request: text()
      .notNull()
      .references(() => paymentRequests.id),
    payer: text().notNull(),
    requester: text().notNull(),
    transaction: text().notNull(),
    envelope: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    hash: text(),
  },
  (table) => [index("external_payments_request").on(table.request)],
);

export const grantCampaigns = pgTable(
  "grant_campaigns",
  {
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    id: text().notNull(),
    pausedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.network, table.testnetEpoch, table.id] }),
  ],
);

export const grantClaims = pgTable(
  "grant_claims",
  {
    id: uuid().primaryKey(),
    network: text().notNull(),
    testnetEpoch: text().notNull(),
    campaign: text().notNull(),
    wallet: text()
      .notNull()
      .references(() => wallets.address),
    treasury: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    status: text({ enum: ["pending", "settled", "released"] }).notNull(),
    envelope: text().notNull(),
    hash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    replacements: integer().notNull().default(0),
    failure: text({ enum: ["expired", "rejected"] }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("grant_claims_one_per_wallet")
      .on(table.network, table.testnetEpoch, table.campaign, table.wallet)
      .where(sql`${table.status} <> 'released'`),
    index("grant_claims_campaign_status").on(
      table.network,
      table.testnetEpoch,
      table.campaign,
      table.status,
    ),
    index("grant_claims_hash").on(table.hash),
    index("grant_claims_wallet_settled")
      .on(table.wallet, table.concludedAt)
      .where(sql`${table.status} = 'settled'`),
    check("grant_claims_positive_amount", sql`${table.amount} > 0`),
    check(
      "grant_claims_concluded",
      sql`(${table.status} = 'pending') = (${table.concludedAt} is null)`,
    ),
    check(
      "grant_claims_released_failure",
      sql`(${table.status} = 'released') = (${table.failure} is not null)`,
    ),
  ],
);
