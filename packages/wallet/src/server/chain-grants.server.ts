import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { AccountAddress, PositiveAmount } from "../contract";
import type { SubmissionRejected } from "./Chain.server";
import type { ChainUnreachable } from "./chain-errors.server";
import type { Sealed } from "./chain-settlement.server";

export interface GrantTreasury {
  readonly address: AccountAddress;
  sealGrant(
    recipient: AccountAddress,
    amount: PositiveAmount,
  ): Effect.Effect<Sealed, ChainUnreachable>;
  submitGrant(
    sealed: Sealed,
  ): Effect.Effect<void, ChainUnreachable | SubmissionRejected>;
}

export interface GrantChain {
  readonly grantTreasury: Option.Option<GrantTreasury>;
}
