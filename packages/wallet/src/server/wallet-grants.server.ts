import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import {
  type AccountAddress,
  type GrantAvailability,
  type GrantClaimStep,
  GrantNotClaimed,
  GrantPending,
  GrantReceived,
  GrantsAvailable,
  GrantsExhausted,
  GrantsPaused,
  GrantsProcessing,
  type HumanCheckToken,
  NeedsReopening,
  NoGrantCampaign,
  NotOpened,
  type OwnGrantStep,
  baseAsset,
} from "../contract";
import { grantPauseSeconds, grantReplacementLimit } from "../policy";
import {
  Chain,
  type ChainUnreachable,
  type GrantTreasury,
} from "./Chain.server";
import { Directory } from "./Directory.server";
import {
  type GrantClaim,
  GrantClaims,
  type GrantTally,
  Reserved,
} from "./GrantClaims.server";
import { HumanCheck, type HumanCheckUnavailable } from "./HumanCheck.server";
import { type GrantCampaignSettings, WalletSettings } from "./settings.server";
import { confirmedReads } from "./wallet-reads.server";
import type { StoreFailure } from "./store-failure.server";
import { ReconcileGrant, WorkQueue, announcer } from "./work-queue.server";

interface RunningCampaign {
  readonly terms: GrantCampaignSettings;
  readonly treasury: GrantTreasury;
}

const termsOf = (terms: GrantCampaignSettings) => ({
  asset: baseAsset,
  amount: terms.amount,
  total: Number(terms.cap / terms.amount),
});

const availableOf = (terms: GrantCampaignSettings, tally: GrantTally) =>
  tally.committed >= terms.cap
    ? 0
    : Number((terms.cap - tally.committed) / terms.amount);

const stepOf = (claim: GrantClaim): GrantPending | GrantReceived => {
  const fields = { id: claim.id, asset: baseAsset, amount: claim.amount };

  return claim.status === "settled" && Option.isSome(claim.concludedAt)
    ? new GrantReceived({ ...fields, receivedAt: claim.concludedAt.value })
    : new GrantPending(fields);
};

export const grantFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const claims = yield* GrantClaims;
  const directory = yield* Directory;
  const humanCheck = yield* HumanCheck;
  const settings = yield* WalletSettings;
  const announce = announcer(yield* WorkQueue);
  const { readStanding, readBalance } = yield* confirmedReads;

  const running: Option.Option<RunningCampaign> = Option.zipWith(
    Option.fromUndefinedOr(settings.grantCampaign),
    chain.grantTreasury,
    (terms, treasury) => ({ terms, treasury }),
  );

  const availabilityOf = Effect.fn("Wallet.grantAvailabilityOf")(function* (
    terms: GrantCampaignSettings,
    tally: GrantTally,
  ) {
    const now = yield* DateTime.now;
    const shown = termsOf(terms);
    const available = availableOf(terms, tally);

    const paused = Option.exists(
      tally.pausedAt,
      (pausedAt) =>
        DateTime.toEpochMillis(now) - DateTime.toEpochMillis(pausedAt) <
        grantPauseSeconds * 1000,
    );

    if (paused) return new GrantsPaused({ ...shown, available });

    if (available > 0) return new GrantsAvailable({ ...shown, available });

    return tally.pending > 0
      ? new GrantsProcessing(shown)
      : new GrantsExhausted(shown);
  });

  const treasuryFor = (claim: GrantClaim) =>
    Option.filter(
      chain.grantTreasury,
      ({ address }) => address === claim.treasury,
    );

  const sent = Effect.fn("Wallet.sendGrant")(function* (claim: GrantClaim) {
    const treasury = treasuryFor(claim);

    if (Option.isNone(treasury))
      return yield* Effect.logWarning("Grant treasury is no longer configured");

    yield* treasury.value
      .submitGrant(claim.sealed)
      .pipe(
        Effect.catchTag("ChainUnreachable", (failure) =>
          Effect.logWarning("Grant submission unconfirmed", failure),
        ),
      );
  });

  const submitted = Effect.fn("Wallet.submitGrant")(function* (
    claim: GrantClaim,
  ) {
    yield* sent(claim).pipe(
      Effect.catchTag("SubmissionRejected", (refusal) =>
        Effect.logWarning("Grant submission refused", refusal).pipe(
          Effect.andThen(claims.pause(claim.campaign)),
        ),
      ),
    );
    yield* announce(new ReconcileGrant({ id: claim.id }));
  });

  const resent = (claim: GrantClaim) =>
    sent(claim).pipe(
      Effect.catchTag("SubmissionRejected", (refusal) =>
        Effect.logWarning("Grant resubmission refused", refusal),
      ),
    );

  const paused = Effect.fn("Wallet.pausedGrants")(function* (
    terms: GrantCampaignSettings,
  ) {
    const tally = yield* claims.tally(terms.id);

    return new GrantsPaused({
      ...termsOf(terms),
      available: availableOf(terms, tally),
    });
  });

  const released = Effect.fn("Wallet.releaseGrant")(function* (
    claim: GrantClaim,
    failure: "expired" | "rejected",
  ) {
    yield* claims.release(claim, failure);
    yield* claims.pause(claim.campaign);

    return false;
  });

  const replaced = Effect.fn("Wallet.replaceGrant")(function* (
    claim: GrantClaim,
  ) {
    const treasury = treasuryFor(claim);

    if (claim.replacements >= grantReplacementLimit || Option.isNone(treasury))
      return yield* released(claim, "expired");

    const fresh = yield* treasury.value.sealGrant(claim.wallet, claim.amount);
    const swapped = yield* claims.replace(claim, fresh);

    if (Option.isSome(swapped)) {
      yield* submitted(swapped.value);

      return false;
    }

    return Option.exists(
      yield* claims.find(claim.id),
      ({ status }) => status === "pending",
    );
  });

  const reconcile = Effect.fn("Wallet.reconcileGrant")(function* (
    claim: GrantClaim,
  ): Effect.fn.Return<boolean, StoreFailure | ChainUnreachable> {
    if (claim.status !== "pending") return false;

    const settlement = yield* chain.settlement(claim.sealed);

    return yield* Match.valueTags(settlement, {
      Applied: ({ at }) => claims.settle(claim, at).pipe(Effect.as(false)),
      Rejected: () => released(claim, "rejected"),
      Expired: () => replaced(claim),
      Undecided: () => resent(claim).pipe(Effect.as(true)),
    });
  });

  const currentHeld = Effect.fn("Wallet.currentGrant")(function* (
    campaign: string,
    wallet: AccountAddress,
  ) {
    const held = yield* claims.held(campaign, wallet);

    if (Option.isNone(held) || held.value.status !== "pending") return held;

    yield* reconcile(held.value);

    return yield* claims.held(campaign, wallet);
  });

  const grantAvailability = Effect.fn("Wallet.grantAvailability")(
    function* (): Effect.fn.Return<GrantAvailability, StoreFailure> {
      if (Option.isNone(running)) return new NoGrantCampaign();

      const { terms } = running.value;

      return yield* availabilityOf(terms, yield* claims.tally(terms.id));
    },
  );

  const ownGrant = Effect.fn("Wallet.ownGrant")(function* (
    address: AccountAddress,
  ): Effect.fn.Return<OwnGrantStep, StoreFailure | ChainUnreachable> {
    const campaign = Option.fromUndefinedOr(settings.grantCampaign);

    if (Option.isNone(campaign)) return new NoGrantCampaign();

    const held = yield* currentHeld(campaign.value.id, address);

    if (Option.isSome(held)) return stepOf(held.value);

    return Option.isSome(running)
      ? new GrantNotClaimed()
      : new NoGrantCampaign();
  });

  const reserved = Effect.fn("Wallet.reserveGrant")(function* (
    { terms, treasury }: RunningCampaign,
    address: AccountAddress,
  ) {
    const sealed = yield* treasury.sealGrant(address, terms.amount);

    const outcome = yield* claims.reserve({
      campaign: terms.id,
      wallet: address,
      treasury: treasury.address,
      amount: terms.amount,
      cap: terms.cap,
      sealed,
    });

    return yield* Reserved.$match(outcome, {
      CapReached: ({ processing }) =>
        Effect.succeed(
          processing
            ? new GrantsProcessing(termsOf(terms))
            : new GrantsExhausted(termsOf(terms)),
        ),
      Paused: () => paused(terms),
      AlreadyHeld: () =>
        Effect.gen(function* () {
          const held = yield* currentHeld(terms.id, address);

          return Option.isSome(held)
            ? stepOf(held.value)
            : yield* paused(terms);
        }),
      Reserved: ({ claim }) => submitted(claim).pipe(Effect.as(stepOf(claim))),
    });
  });

  const claimGrant = Effect.fn("Wallet.claimGrant")(function* (
    address: AccountAddress,
    token: Option.Option<HumanCheckToken>,
  ): Effect.fn.Return<
    GrantClaimStep,
    StoreFailure | ChainUnreachable | HumanCheckUnavailable
  > {
    if (Option.isNone(running)) return new NoGrantCampaign();

    const { terms, treasury } = running.value;
    const held = yield* currentHeld(terms.id, address);

    if (Option.isSome(held)) return stepOf(held.value);

    const wallet = yield* directory.byAddress(address);

    if (Option.isNone(wallet) || wallet.value.status === "opening")
      return new NotOpened();

    const reopening = () =>
      directory
        .profile(wallet.value)
        .pipe(Effect.map((profile) => new NeedsReopening({ profile })));

    if (wallet.value.status === "recovered") return yield* reopening();

    const shown = yield* availabilityOf(terms, yield* claims.tally(terms.id));

    if (!(shown instanceof GrantsAvailable)) return shown;

    const refusal = yield* humanCheck.verify(token);

    if (Option.isSome(refusal)) return refusal.value;

    if ((yield* readStanding(address)) !== "open") return yield* reopening();

    const funds = yield* readBalance(treasury.address);

    const funded = Option.exists(funds, (balance) => balance >= terms.amount);

    if (!funded) {
      yield* Effect.logWarning("Grant treasury cannot cover another grant");
      yield* claims.pause(terms.id);

      return new GrantsPaused({
        ...termsOf(terms),
        available: shown.available,
      });
    }

    return yield* reserved(running.value, address);
  });

  return {
    grantAvailability,
    claimGrant,
    ownGrant,
    reconcileGrant: reconcile,
  };
});
