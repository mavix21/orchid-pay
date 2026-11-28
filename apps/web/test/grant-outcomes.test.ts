import {
  GrantsExhausted,
  GrantsPaused,
  GrantsProcessing,
  PositiveAmount,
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
    true,
    { action: "wallet", walletReady: false },
  ],
  [
    "last grant claimed before any account",
    new GrantsExhausted(terms),
    false,
    { action: "explore", walletReady: false },
  ],
  [
    "remaining grants pending while the account opened",
    new GrantsProcessing(terms),
    true,
    { action: "claim", walletReady: true },
  ],
  [
    "campaign paused while the account opened",
    new GrantsPaused({ ...terms, available: 3 }),
    true,
    { action: "claim", walletReady: true },
  ],
])("%s", (_, outcome, walletReady, expected) => {
  const halted = Option.liftPredicate(
    claimNext(outcome, walletReady),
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
