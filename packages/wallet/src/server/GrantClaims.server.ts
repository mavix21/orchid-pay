import { Database } from "@workspace/db";
import { and, eq, inArray, lte, ne, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountAddress, GrantId, PositiveAmount } from "../contract";
import { grantPauseSeconds, sweepBatchSize } from "../policy";
import { epochAt, network } from "../record-network";
import { Sealed } from "./chain-settlement.server";
import { StoreFailure } from "./store-failure.server";
import { notCheckedSince, stuckSince } from "./sweep-selection.server";
import { grantCampaigns, grantClaims } from "./tables.server";

export interface GrantClaim {
  readonly id: GrantId;
  readonly campaign: string;
  readonly wallet: AccountAddress;
  readonly treasury: AccountAddress;
  readonly amount: PositiveAmount;
  readonly status: "pending" | "settled" | "released";
  readonly sealed: Sealed;
  readonly replacements: number;
  readonly concludedAt: Option.Option<DateTime.Utc>;
}

export interface GrantTally {
  readonly committed: bigint;
  readonly pending: number;
  readonly pausedAt: Option.Option<DateTime.Utc>;
}

export interface GrantReservation {
  readonly campaign: string;
  readonly wallet: AccountAddress;
  readonly treasury: AccountAddress;
  readonly amount: PositiveAmount;
  readonly cap: PositiveAmount;
  readonly sealed: Sealed;
}

export type Reserved = Data.TaggedEnum<{
  Reserved: { readonly claim: GrantClaim };
  AlreadyHeld: { readonly claim: GrantClaim };
  CapReached: { readonly processing: boolean };
  Paused: {};
}>;

export const Reserved = Data.taggedEnum<Reserved>();

type ClaimRow = typeof grantClaims.$inferSelect;

const claimOf = (row: ClaimRow) =>
  Effect.try({
    try: (): GrantClaim => ({
      id: Schema.decodeSync(GrantId)(row.id),
      campaign: row.campaign,
      wallet: Schema.decodeSync(AccountAddress)(row.wallet),
      treasury: Schema.decodeSync(AccountAddress)(row.treasury),
      amount: Schema.decodeSync(PositiveAmount)(row.amount.toString()),
      status: row.status,
      sealed: new Sealed({
        envelope: row.envelope,
        hash: row.hash,
        expiresAt: DateTime.makeUnsafe(row.expiresAt),
      }),
      replacements: row.replacements,
      concludedAt: Option.map(
        Option.fromNullOr(row.concludedAt),
        DateTime.makeUnsafe,
      ),
    }),
    catch: (cause) => new StoreFailure({ cause }),
  });

const stored = <A, E>(query: Effect.Effect<A, E>) =>
  query.pipe(Effect.mapError((cause) => new StoreFailure({ cause })));

const committedStatuses: Array<ClaimRow["status"]> = ["pending", "settled"];

export class GrantClaims extends Context.Service<
  GrantClaims,
  {
    tally(campaign: string): Effect.Effect<GrantTally, StoreFailure>;
    held(
      campaign: string,
      wallet: AccountAddress,
    ): Effect.Effect<Option.Option<GrantClaim>, StoreFailure>;
    find(id: GrantId): Effect.Effect<Option.Option<GrantClaim>, StoreFailure>;
    reserve(
      reservation: GrantReservation,
    ): Effect.Effect<Reserved, StoreFailure>;
    settle(
      claim: GrantClaim,
      at: DateTime.Utc,
    ): Effect.Effect<void, StoreFailure>;
    release(
      claim: GrantClaim,
      failure: "expired" | "rejected",
    ): Effect.Effect<void, StoreFailure>;
    replace(
      claim: GrantClaim,
      sealed: Sealed,
    ): Effect.Effect<Option.Option<GrantClaim>, StoreFailure>;
    pause(campaign: string): Effect.Effect<void, StoreFailure>;
    inFlight(
      runStartedAt: DateTime.Utc,
    ): Effect.Effect<ReadonlyArray<GrantClaim>, StoreFailure>;
  }
>()("@workspace/wallet/server/GrantClaims") {
  static readonly layer = Layer.effect(
    GrantClaims,
    Effect.gen(function* () {
      const db = yield* Database;
      const currentEpoch = Effect.map(Clock.currentTimeMillis, epochAt);

      const inCampaign = (epoch: string, campaign: string) =>
        and(
          eq(grantClaims.network, network),
          eq(grantClaims.testnetEpoch, epoch),
          eq(grantClaims.campaign, campaign),
        );

      const campaignRow = (epoch: string, campaign: string) =>
        and(
          eq(grantCampaigns.network, network),
          eq(grantCampaigns.testnetEpoch, epoch),
          eq(grantCampaigns.id, campaign),
        );

      const tally = Effect.fn("GrantClaims.tally")(function* (
        campaign: string,
      ) {
        const epoch = yield* currentEpoch;

        const [totals] = yield* stored(
          db
            .select({
              committed: sql<string>`coalesce(sum(${grantClaims.amount}), 0)::text`,
              pending: sql<number>`(count(*) filter (where ${grantClaims.status} = 'pending'))::int`,
            })
            .from(grantClaims)
            .where(
              and(
                inCampaign(epoch, campaign),
                inArray(grantClaims.status, committedStatuses),
              ),
            ),
        );

        const [paused] = yield* stored(
          db
            .select({ pausedAt: grantCampaigns.pausedAt })
            .from(grantCampaigns)
            .where(campaignRow(epoch, campaign)),
        );

        return {
          committed: BigInt(totals?.committed ?? "0"),
          pending: totals?.pending ?? 0,
          pausedAt: Option.map(
            Option.fromNullishOr(paused?.pausedAt),
            DateTime.makeUnsafe,
          ),
        } satisfies GrantTally;
      });

      const held = Effect.fn("GrantClaims.held")(function* (
        campaign: string,
        wallet: AccountAddress,
      ) {
        const epoch = yield* currentEpoch;

        const rows = yield* stored(
          db
            .select()
            .from(grantClaims)
            .where(
              and(
                inCampaign(epoch, campaign),
                eq(grantClaims.wallet, wallet),
                ne(grantClaims.status, "released"),
              ),
            ),
        );

        return rows[0] === undefined
          ? Option.none()
          : Option.some(yield* claimOf(rows[0]));
      });

      const find = Effect.fn("GrantClaims.find")(function* (id: GrantId) {
        const rows = yield* stored(
          db.select().from(grantClaims).where(eq(grantClaims.id, id)),
        );

        return rows[0] === undefined
          ? Option.none()
          : Option.some(yield* claimOf(rows[0]));
      });

      const reserve = Effect.fn("GrantClaims.reserve")(function* (
        reservation: GrantReservation,
      ) {
        const epoch = yield* currentEpoch;
        const scope = inCampaign(epoch, reservation.campaign);

        const pauseEndsBefore = DateTime.toDateUtc(
          DateTime.subtract(yield* DateTime.now, {
            seconds: grantPauseSeconds,
          }),
        );

        const outcome = yield* stored(
          db.transaction((tx) =>
            Effect.gen(function* () {
              yield* tx
                .insert(grantCampaigns)
                .values({
                  network,
                  testnetEpoch: epoch,
                  id: reservation.campaign,
                })
                .onConflictDoNothing();

              const [locked] = yield* tx
                .select({ pausedAt: grantCampaigns.pausedAt })
                .from(grantCampaigns)
                .where(campaignRow(epoch, reservation.campaign))
                .for("update");

              const [existing] = yield* tx
                .select()
                .from(grantClaims)
                .where(
                  and(
                    scope,
                    eq(grantClaims.wallet, reservation.wallet),
                    ne(grantClaims.status, "released"),
                  ),
                );

              if (existing !== undefined)
                return { kind: "held" as const, row: existing };

              if (
                locked?.pausedAt !== null &&
                locked?.pausedAt !== undefined &&
                locked.pausedAt > pauseEndsBefore
              )
                return { kind: "paused" as const };

              const [totals] = yield* tx
                .select({
                  committed: sql<string>`coalesce(sum(${grantClaims.amount}), 0)::text`,
                  pending: sql<number>`(count(*) filter (where ${grantClaims.status} = 'pending'))::int`,
                })
                .from(grantClaims)
                .where(
                  and(scope, inArray(grantClaims.status, committedStatuses)),
                );

              if (
                BigInt(totals?.committed ?? "0") + reservation.amount >
                reservation.cap
              )
                return {
                  kind: "full" as const,
                  processing: (totals?.pending ?? 0) > 0,
                };

              const [inserted] = yield* tx
                .insert(grantClaims)
                .values({
                  id: crypto.randomUUID(),
                  network,
                  testnetEpoch: epoch,
                  campaign: reservation.campaign,
                  wallet: reservation.wallet,
                  treasury: reservation.treasury,
                  amount: reservation.amount,
                  status: "pending",
                  envelope: reservation.sealed.envelope,
                  hash: reservation.sealed.hash,
                  expiresAt: DateTime.toDateUtc(reservation.sealed.expiresAt),
                })
                .returning();

              return { kind: "reserved" as const, row: inserted };
            }),
          ),
        );

        if (outcome.kind === "full")
          return Reserved.CapReached({ processing: outcome.processing });

        if (outcome.kind === "paused") return Reserved.Paused();

        if (outcome.row === undefined)
          return yield* new StoreFailure({
            cause: new Error("The grant reservation returned no claim"),
          });

        const claim = yield* claimOf(outcome.row);

        return outcome.kind === "held"
          ? Reserved.AlreadyHeld({ claim })
          : Reserved.Reserved({ claim });
      });

      const stillPending = (claim: GrantClaim) =>
        and(
          eq(grantClaims.id, claim.id),
          eq(grantClaims.hash, claim.sealed.hash),
          eq(grantClaims.status, "pending"),
        );

      const settle = Effect.fn("GrantClaims.settle")(function* (
        claim: GrantClaim,
        at: DateTime.Utc,
      ) {
        yield* stored(
          db
            .update(grantClaims)
            .set({ status: "settled", concludedAt: DateTime.toDateUtc(at) })
            .where(stillPending(claim)),
        );
      });

      const release = Effect.fn("GrantClaims.release")(function* (
        claim: GrantClaim,
        failure: "expired" | "rejected",
      ) {
        const now = yield* DateTime.now;

        yield* stored(
          db
            .update(grantClaims)
            .set({
              status: "released",
              failure,
              concludedAt: DateTime.toDateUtc(now),
            })
            .where(stillPending(claim)),
        );
      });

      const replace = Effect.fn("GrantClaims.replace")(function* (
        claim: GrantClaim,
        sealed: Sealed,
      ) {
        const rows = yield* stored(
          db
            .update(grantClaims)
            .set({
              envelope: sealed.envelope,
              hash: sealed.hash,
              expiresAt: DateTime.toDateUtc(sealed.expiresAt),
              replacements: sql`${grantClaims.replacements} + 1`,
              sweepCheckedAt: null,
            })
            .where(stillPending(claim))
            .returning(),
        );

        return rows[0] === undefined
          ? Option.none()
          : Option.some(yield* claimOf(rows[0]));
      });

      const pause = Effect.fn("GrantClaims.pause")(function* (
        campaign: string,
      ) {
        const epoch = yield* currentEpoch;
        const now = DateTime.toDateUtc(yield* DateTime.now);

        yield* stored(
          db
            .insert(grantCampaigns)
            .values({
              network,
              testnetEpoch: epoch,
              id: campaign,
              pausedAt: now,
            })
            .onConflictDoUpdate({
              target: [
                grantCampaigns.network,
                grantCampaigns.testnetEpoch,
                grantCampaigns.id,
              ],
              set: { pausedAt: now },
            }),
        );
      });

      const inFlight = Effect.fn("GrantClaims.inFlight")(function* (
        runStartedAt: DateTime.Utc,
      ) {
        const now = yield* DateTime.now;

        const stuck = and(
          eq(grantClaims.network, network),
          eq(grantClaims.testnetEpoch, epochAt(DateTime.toEpochMillis(now))),
          eq(grantClaims.status, "pending"),
          lte(grantClaims.expiresAt, stuckSince(now)),
          notCheckedSince(grantClaims.sweepCheckedAt, runStartedAt),
        );

        const rows = yield* stored(
          db
            .update(grantClaims)
            .set({ sweepCheckedAt: DateTime.toDateUtc(now) })
            .where(
              and(
                stuck,
                inArray(
                  grantClaims.id,
                  db
                    .select({ id: grantClaims.id })
                    .from(grantClaims)
                    .where(stuck)
                    .orderBy(
                      sql`${grantClaims.sweepCheckedAt} asc nulls first`,
                      grantClaims.id,
                    )
                    .limit(sweepBatchSize),
                ),
              ),
            )
            .returning(),
        );

        return yield* Effect.forEach(rows, claimOf);
      });

      return GrantClaims.of({
        tally,
        held,
        find,
        reserve,
        settle,
        release,
        replace,
        pause,
        inFlight,
      });
    }),
  );
}
