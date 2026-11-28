import { Amount, PositiveAmount } from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface OnwardShare {
  readonly kept: Amount;
  readonly onward: PositiveAmount;
}

const decodeAmount = Schema.decodeUnknownOption(Amount);

const decodePositive = Schema.decodeUnknownOption(PositiveAmount);

export const onwardShare = (
  granted: PositiveAmount,
): Option.Option<OnwardShare> =>
  Option.zipWith(
    decodeAmount(`${granted - granted / 2n}`),
    decodePositive(`${granted / 2n}`),
    (kept, onward) => ({ kept, onward }),
  );
