import {
  GrantsExhausted,
  GrantsProcessing,
  PositiveAmount,
  RateLimited,
  baseAsset,
} from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { ClaimNext, claimNext } from "../src/grants/grant-outcomes";

const terms = {
  asset: baseAsset,
  amount: Schema.decodeSync(PositiveAmount)("1000000"),
  total: 50,
};

it.each([
  [
    "last grant claimed while the account opened",
    new GrantsExhausted(terms),
    { action: "wallet", walletReady: false },
  ],
  [
    "remaining grants pending while the account opened",
    new GrantsProcessing(terms),
    { action: "claim", walletReady: true },
  ],
  [
    "grant service unreachable right after the account opened",
    new RateLimited(),
    { action: "claim", walletReady: true },
  ],
])("%s", (_, outcome, expected) => {
  const halted = Option.liftPredicate(
    claimNext(outcome, true),
    ClaimNext.$is("Halt"),
  ).pipe(
    Option.map(({ outcome: tag, screen }) => ({
      outcome: tag,
      action: screen.action,
      walletReady: screen.walletReady,
    })),
  );

  expect(halted).toEqual(Option.some({ outcome: outcome._tag, ...expected }));
});
