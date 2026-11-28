import { expect, layer } from "@effect/vitest";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  DepositActivity,
  GrantActivity,
  GrantsPaused,
  HumanCheckToken,
} from "../src/contract";
import { Expired, Rejected } from "../src/server/Chain.server";
import { ReconcileGrant } from "../src/server/work-queue.server";
import { Wallet } from "../src/server/Wallet.server";
import { assertTagged } from "./tagged";
import { type TestKey, randomKey } from "./test-keys";
import {
  accountState,
  activityOf,
  addressOf,
  amount,
  attend,
  fundedWallet,
  grantTreasuryAddress,
  settleHash,
  sweepNow,
  useDisposableDatabase,
  walletTestLayer,
  world,
} from "./wallet-harness";

useDisposableDatabase();

const passed = Option.some(Schema.decodeSync(HumanCheckToken)("passed"));

const claim = (key: TestKey, token = passed) =>
  Wallet.use((wallet) => wallet.claimGrant(addressOf(key), token));

const ownGrant = (key: TestKey) =>
  Wallet.use((wallet) => wallet.ownGrant(addressOf(key)));

const availability = Wallet.use((wallet) => wallet.grantAvailability);

const fundTreasury = (units: string) =>
  world.accounts.set(
    grantTreasuryAddress,
    accountState({ balance: Option.some(amount(units)) }),
  );

const grantSubmissions = () =>
  world.submitted.filter(({ envelope }) =>
    envelope.startsWith("memory-grant-"),
  );

const submittedHashes = () =>
  new Set(grantSubmissions().map((sealed) => sealed.hash));

const lastSubmitted = () =>
  Option.getOrThrow(Option.fromNullishOr(grantSubmissions().at(-1))).hash;

const pendingClaim = Effect.fn(function* (key: TestKey) {
  const step = yield* claim(key);

  assertTagged(step, "GrantPending");

  return step;
});

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "grants a wallet once, answers repeats with that grant without a human check and lists it once in activity",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");
          const granted = yield* pendingClaim(maria);

          expect(granted.amount).toBe(1_000_000n);

          world.humanCheckRefused = true;

          expect(yield* claim(maria, Option.none())).toEqual(granted);

          const hash = lastSubmitted();

          expect(submittedHashes()).toEqual(new Set([hash]));

          const shown = yield* availability;

          assertTagged(shown, "GrantsAvailable");
          expect(shown).toMatchObject({ total: 3, available: 2 });

          settleHash(hash);
          world.deposits.set(addressOf(maria), [
            {
              eventId: crypto.randomUUID(),
              from: grantTreasuryAddress,
              amount: 1_000_000n,
              hash,
              ledger: 3_000_000_000,
              closedAt: DateTime.nowUnsafe(),
            },
          ]);

          const received = yield* claim(maria, Option.none());

          assertTagged(received, "GrantReceived");
          expect(received.id).toBe(granted.id);
          expect(yield* ownGrant(maria)).toEqual(received);

          const { entries } = yield* activityOf(
            yield* Wallet,
            addressOf(maria),
          );

          expect(
            entries.flatMap((entry) =>
              entry instanceof GrantActivity ? [entry.id] : [],
            ),
          ).toEqual([granted.id]);
          expect(
            entries.filter((entry) => entry instanceof DepositActivity),
          ).toEqual([]);
        }),
    );

    it.effect(
      "lets only one of two simultaneous claims take the final slot, then reports the campaign exhausted",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const first = yield* fundedWallet("ana");
          const second = yield* fundedWallet("bruno");

          const racers = [
            yield* fundedWallet("carla"),
            yield* fundedWallet("diego"),
          ];

          yield* pendingClaim(first);
          yield* pendingClaim(second);

          const outcomes = yield* Effect.all(
            racers.map((key) => claim(key)),
            { concurrency: "unbounded" },
          );

          expect(outcomes.map(({ _tag }) => _tag).sort()).toEqual([
            "GrantPending",
            "GrantsProcessing",
          ]);
          expect(submittedHashes().size).toBe(3);

          for (const hash of submittedHashes()) settleHash(hash);

          yield* Effect.forEach(
            world.queued.filter((work) => work instanceof ReconcileGrant),
            (work) => attend(work),
          );

          const loser =
            racers[
              outcomes.findIndex(({ _tag }) => _tag === "GrantsProcessing")
            ];

          assertTagged(
            yield* claim(Option.getOrThrow(Option.fromNullishOr(loser))),
            "GrantsExhausted",
          );
          assertTagged(yield* availability, "GrantsExhausted");
        }),
    );

    it.effect(
      "keeps a claim whose submission was lost and only ever resubmits its stored bytes",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");

          world.failSubmit = true;

          const granted = yield* pendingClaim(maria);

          world.failSubmit = false;

          const repeats = yield* Effect.all([claim(maria), claim(maria)], {
            concurrency: "unbounded",
          });

          expect(repeats).toEqual([granted, granted]);
          assertTagged(
            yield* attend(new ReconcileGrant({ id: granted.id })),
            "WorkRetry",
          );
          expect(grantSubmissions().length).toBeGreaterThan(1);
          expect(submittedHashes()).toEqual(new Set([lastSubmitted()]));
        }),
    );

    it.effect(
      "replaces an expired grant with new bytes and frees its slot once the replacement budget is spent",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");
          const granted = yield* pendingClaim(maria);
          const expiredHashes = new Set<string>();

          const expire = Effect.gen(function* () {
            const hash = lastSubmitted();

            expiredHashes.add(hash);
            world.evidence.set(hash, new Expired());

            return yield* attend(new ReconcileGrant({ id: granted.id }));
          });

          assertTagged(yield* expire, "WorkFinished");
          expect(yield* ownGrant(maria)).toEqual(granted);
          expect(expiredHashes.has(lastSubmitted())).toBe(false);

          yield* expire;
          yield* expire;
          assertTagged(yield* expire, "WorkFinished");

          expect(expiredHashes.size).toBe(4);
          assertTagged(yield* ownGrant(maria), "GrantNotClaimed");
          expect(yield* availability).toEqual(
            new GrantsPaused({
              asset: granted.asset,
              amount: granted.amount,
              total: 3,
              available: 3,
            }),
          );
        }),
    );

    it.effect(
      "settles a pending grant that its queued work left unfinished when the sweep finds it",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");
          const granted = yield* pendingClaim(maria);

          settleHash(lastSubmitted());
          yield* Database.use((db) =>
            db.execute(
              sql`update grant_claims set "expiresAt" = "expiresAt" - interval '1 hour'`,
            ),
          );
          yield* sweepNow;

          const { entries } = yield* activityOf(
            yield* Wallet,
            addressOf(maria),
          );

          expect(
            entries.flatMap((entry) =>
              entry instanceof GrantActivity ? [entry.id] : [],
            ),
          ).toEqual([granted.id]);
        }),
    );

    it.effect(
      "pauses the campaign without reserving when its treasury cannot cover a grant",
      () =>
        Effect.gen(function* () {
          fundTreasury("500000");

          const maria = yield* fundedWallet("maria");

          assertTagged(yield* claim(maria), "GrantsPaused");
          assertTagged(yield* ownGrant(maria), "GrantNotClaimed");
          assertTagged(yield* availability, "GrantsPaused");

          fundTreasury("3000000");

          const bruno = yield* fundedWallet("bruno");

          assertTagged(yield* claim(bruno), "GrantsPaused");
        }),
    );

    it.effect(
      "replaces an expired grant only once when two reconciliations race",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");
          const granted = yield* pendingClaim(maria);

          world.evidence.set(lastSubmitted(), new Expired());

          yield* Effect.all(
            [
              attend(new ReconcileGrant({ id: granted.id })),
              attend(new ReconcileGrant({ id: granted.id })),
            ],
            { concurrency: "unbounded" },
          );

          expect(submittedHashes().size).toBe(2);
          expect(yield* ownGrant(maria)).toEqual(granted);
        }),
    );

    it.effect("releases a rejected grant and pauses further claims", () =>
      Effect.gen(function* () {
        fundTreasury("3000000");

        const maria = yield* fundedWallet("maria");
        const granted = yield* pendingClaim(maria);

        world.evidence.set(lastSubmitted(), new Rejected({ code: "Custom" }));

        assertTagged(
          yield* attend(new ReconcileGrant({ id: granted.id })),
          "WorkFinished",
        );
        assertTagged(yield* ownGrant(maria), "GrantNotClaimed");
        assertTagged(
          yield* claim(yield* fundedWallet("bruno")),
          "GrantsPaused",
        );
      }),
    );

    it.effect(
      "refuses a new claim without a passed human check or from a wallet that is not open",
      () =>
        Effect.gen(function* () {
          fundTreasury("3000000");

          const maria = yield* fundedWallet("maria");

          world.humanCheckRefused = true;
          assertTagged(yield* claim(maria), "HumanCheckRefused");
          world.humanCheckRefused = false;
          assertTagged(yield* claim(randomKey()), "NotOpened");
          expect(grantSubmissions()).toEqual([]);
        }),
    );
  },
);
