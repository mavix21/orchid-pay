import type {
  Asset,
  ClaimGrantOutcome,
  GrantAvailabilityOutcome,
  GrantPending,
  GrantReceived,
  OwnGrantOutcome,
  PositiveAmount,
  WalletUnavailable,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Match from "effect/Match";

import type { Answer } from "@/send/use-wallet-task";
import { unavailableMessage } from "@/wallet/unavailable";

import { m } from "@/paraglide/messages";

export interface GrantTerms {
  readonly asset: Asset;
  readonly amount: PositiveAmount;
  readonly total: number;
}

export type GrantAction = "refresh" | "claim" | "explore" | "wallet";

export class GrantScreen {
  constructor(
    readonly title: string,
    readonly message: string,
    readonly action: GrantAction,
    readonly walletReady: boolean = false,
  ) {}
}

export type GrantOffer = Data.TaggedEnum<{
  Open: { readonly terms: GrantTerms; readonly available: number };
  Closed: { readonly outcome: string; readonly screen: GrantScreen };
}>;

export const GrantOffer = Data.taggedEnum<GrantOffer>();

export type ClaimNext = Data.TaggedEnum<{
  Follow: { readonly grant: GrantPending };
  Receive: { readonly grant: GrantReceived };
  ConfirmSession: {};
  OpenWallet: {};
  Refused: {};
  Halt: { readonly outcome: string; readonly screen: GrantScreen };
}>;

export const ClaimNext = Data.taggedEnum<ClaimNext>();

export type OwnNext = Data.TaggedEnum<{
  Follow: { readonly grant: GrantPending };
  Receive: { readonly grant: GrantReceived };
  ConfirmSession: {};
  Offer: {};
}>;

export const OwnNext = Data.taggedEnum<OwnNext>();

const offerScreen = (title: string, message: string, action: GrantAction) =>
  new GrantScreen(title, message, action);

const holderScreen = (title: string, message: string) =>
  new GrantScreen(title, message, "claim", true);

const unreachableTitle = () => m.grant_unreachable_title();

export const grantOffer = (
  outcome: Answer<GrantAvailabilityOutcome>,
): GrantOffer => {
  const closed = (screen: GrantScreen) =>
    GrantOffer.Closed({ outcome: outcome._tag, screen });

  const onUnavailable = (failure: WalletUnavailable) =>
    closed(
      offerScreen(unreachableTitle(), unavailableMessage(failure), "refresh"),
    );

  return Match.valueTags(outcome, {
    GrantsAvailable: ({ asset, amount, total, available }) =>
      GrantOffer.Open({ terms: { asset, amount, total }, available }),
    GrantsProcessing: () =>
      closed(
        offerScreen(
          m.grant_processing_title(),
          m.grant_processing_message(),
          "refresh",
        ),
      ),
    GrantsExhausted: ({ total }) =>
      closed(
        offerScreen(
          m.grant_exhausted_title({ count: total }),
          m.grant_exhausted_message(),
          "explore",
        ),
      ),
    GrantsPaused: () =>
      closed(
        offerScreen(
          m.grant_paused_title(),
          m.grant_paused_message(),
          "refresh",
        ),
      ),
    NoGrantCampaign: () =>
      closed(
        offerScreen(m.grant_none_title(), m.grant_none_message(), "explore"),
      ),
    DeviceFailure: () =>
      closed(
        offerScreen(unreachableTitle(), m.link_device_failed(), "refresh"),
      ),
    Offline: onUnavailable,
    ServerUnreachable: onUnavailable,
    LedgerUnreachable: onUnavailable,
    ServiceFailed: onUnavailable,
    SessionRequired: onUnavailable,
    RateLimited: onUnavailable,
    InvalidResponse: onUnavailable,
  });
};

export const claimNext = (
  outcome: Answer<ClaimGrantOutcome>,
  newlyOpened: boolean,
): ClaimNext => {
  const halt = (screen: GrantScreen) =>
    ClaimNext.Halt({ outcome: outcome._tag, screen });

  const onUnavailable = (failure: WalletUnavailable) =>
    halt(holderScreen(unreachableTitle(), unavailableMessage(failure)));

  return Match.valueTags(outcome, {
    GrantPending: (grant) => ClaimNext.Follow({ grant }),
    GrantReceived: (grant) => ClaimNext.Receive({ grant }),
    GrantsProcessing: () =>
      halt(
        holderScreen(
          m.grant_processing_title(),
          newlyOpened
            ? m.grant_processing_wallet_ready()
            : m.grant_processing_message(),
        ),
      ),
    GrantsExhausted: ({ total }) =>
      halt(
        new GrantScreen(
          m.grant_exhausted_title({ count: total }),
          newlyOpened
            ? m.grant_exhausted_wallet_ready()
            : m.grant_exhausted_holder(),
          "wallet",
        ),
      ),
    GrantsPaused: () =>
      halt(
        holderScreen(
          m.grant_paused_title(),
          newlyOpened
            ? m.grant_paused_wallet_ready()
            : m.grant_paused_message(),
        ),
      ),
    NoGrantCampaign: () =>
      halt(
        new GrantScreen(m.grant_none_title(), m.grant_none_message(), "wallet"),
      ),
    HumanCheckRefused: () => ClaimNext.Refused(),
    NotOpened: () => ClaimNext.OpenWallet(),
    NoWallet: () => ClaimNext.OpenWallet(),
    NeedsReopening: () =>
      halt(
        new GrantScreen(
          m.grant_reopen_title(),
          m.grant_reopen_message(),
          "wallet",
        ),
      ),
    UnsupportedDevice: () =>
      halt(
        new GrantScreen(
          m.grant_unsupported_title(),
          m.device_cannot_store_key(),
          "explore",
        ),
      ),
    SessionRequired: () => ClaimNext.ConfirmSession(),
    DeviceFailure: () =>
      halt(holderScreen(unreachableTitle(), m.link_device_failed())),
    Offline: onUnavailable,
    ServerUnreachable: onUnavailable,
    LedgerUnreachable: onUnavailable,
    ServiceFailed: onUnavailable,
    RateLimited: onUnavailable,
    InvalidResponse: onUnavailable,
  });
};

export const ownNext = (outcome: Answer<OwnGrantOutcome>): OwnNext =>
  Match.valueTags(outcome, {
    DeviceFailure: () => OwnNext.Offer(),
    GrantPending: (grant) => OwnNext.Follow({ grant }),
    GrantReceived: (grant) => OwnNext.Receive({ grant }),
    SessionRequired: () => OwnNext.ConfirmSession(),
    GrantNotClaimed: () => OwnNext.Offer(),
    NoGrantCampaign: () => OwnNext.Offer(),
    NoWallet: () => OwnNext.Offer(),
    UnsupportedDevice: () => OwnNext.Offer(),
    Offline: () => OwnNext.Offer(),
    ServerUnreachable: () => OwnNext.Offer(),
    LedgerUnreachable: () => OwnNext.Offer(),
    ServiceFailed: () => OwnNext.Offer(),
    RateLimited: () => OwnNext.Offer(),
    InvalidResponse: () => OwnNext.Offer(),
  });
