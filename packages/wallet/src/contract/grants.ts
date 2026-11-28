import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Asset, PositiveAmount } from "./assets";
import type { WalletUnavailable } from "./failures";
import { HumanCheckRefused, type HumanCheckToken } from "./human-check";
import { type AccountAddress, DestinationAddress } from "./identity";
import { NeedsReopening, NotOpened } from "./standing";

export const GrantId = Schema.String.check(Schema.isUUID(4)).pipe(
  Schema.brand("GrantId"),
);

export type GrantId = typeof GrantId.Type;

const campaignTerms = {
  asset: Asset,
  amount: PositiveAmount,
  total: Schema.Int,
};

export class GrantsAvailable extends Schema.TaggedClass<GrantsAvailable>()(
  "GrantsAvailable",
  { ...campaignTerms, available: Schema.Int },
) {}

export class GrantsProcessing extends Schema.TaggedClass<GrantsProcessing>()(
  "GrantsProcessing",
  campaignTerms,
) {}

export class GrantsExhausted extends Schema.TaggedClass<GrantsExhausted>()(
  "GrantsExhausted",
  campaignTerms,
) {}

export class GrantsPaused extends Schema.TaggedClass<GrantsPaused>()(
  "GrantsPaused",
  { ...campaignTerms, available: Schema.Int },
) {}

export class NoGrantCampaign extends Schema.TaggedClass<NoGrantCampaign>()(
  "NoGrantCampaign",
  {},
) {}

export const GrantAvailability = Schema.Union([
  GrantsAvailable,
  GrantsProcessing,
  GrantsExhausted,
  GrantsPaused,
  NoGrantCampaign,
]);

export type GrantAvailability = typeof GrantAvailability.Type;

const grantFields = {
  id: GrantId,
  asset: Asset,
  amount: PositiveAmount,
};

export class GrantPending extends Schema.TaggedClass<GrantPending>()(
  "GrantPending",
  grantFields,
) {}

export class GrantReceived extends Schema.TaggedClass<GrantReceived>()(
  "GrantReceived",
  { ...grantFields, receivedAt: Schema.DateTimeUtcFromString },
) {}

export class GrantNotClaimed extends Schema.TaggedClass<GrantNotClaimed>()(
  "GrantNotClaimed",
  {},
) {}

export const GrantClaimStep = Schema.Union([
  GrantPending,
  GrantReceived,
  GrantsProcessing,
  GrantsExhausted,
  GrantsPaused,
  NoGrantCampaign,
  HumanCheckRefused,
  NotOpened,
  NeedsReopening,
]);

export type GrantClaimStep = typeof GrantClaimStep.Type;

export const OwnGrantStep = Schema.Union([
  GrantPending,
  GrantReceived,
  GrantNotClaimed,
  NoGrantCampaign,
]);

export type OwnGrantStep = typeof OwnGrantStep.Type;

export class GrantActivity extends Schema.TaggedClass<GrantActivity>()(
  "GrantActivity",
  {
    id: GrantId,
    createdAt: Schema.DateTimeUtcFromString,
    from: DestinationAddress,
    asset: Asset,
    amount: PositiveAmount,
  },
) {}

export interface GrantPort<E = WalletUnavailable> {
  grantAvailability(): Effect.Effect<GrantAvailability, E>;
  claimGrant(
    address: AccountAddress,
    humanCheck: Option.Option<HumanCheckToken>,
  ): Effect.Effect<GrantClaimStep, E>;
  ownGrant(address: AccountAddress): Effect.Effect<OwnGrantStep, E>;
}
