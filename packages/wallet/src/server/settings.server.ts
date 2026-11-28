import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type * as Redacted from "effect/Redacted";
import type { PositiveAmount } from "../contract";

export const defaultRpcTimeout = Duration.seconds(10);

export const rpcReadConcurrency = 4;

export interface GrantCampaignSettings {
  readonly id: string;
  readonly amount: PositiveAmount;
  readonly cap: PositiveAmount;
  readonly treasurySecret: Redacted.Redacted<string>;
}

export class WalletSettings extends Context.Service<
  WalletSettings,
  {
    readonly rpcUrl: string;
    readonly rpcTimeout?: Duration.Input;
    readonly sponsorSecret: Redacted.Redacted<string>;
    readonly passkeyOrigins: ReadonlyArray<string>;
    readonly humanCheckSecret: Redacted.Redacted<string>;
    readonly sessionSecret: Redacted.Redacted<string>;
    readonly grantCampaign?: GrantCampaignSettings;
  }
>()("@workspace/wallet/server/WalletSettings") {}
