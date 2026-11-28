import { address, getBase58Decoder } from "@solana/kit";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AccountAddress, type PositiveAmount } from "../contract";
import type { GrantChain, GrantTreasury } from "../server/chain-grants.server";
import { Sealed } from "../server/chain-settlement.server";
import { draftWindowFor } from "./draft-chain.server";
import { encodeSealedEnvelope } from "./envelope-codec";
import { computeUnitLimits, grantMessage } from "./envelope-drafts";
import { solanaProfile } from "./profile";
import type { SolanaRpc } from "./rpc.server";
import { type SolanaSponsor, solanaSponsor } from "./seal.server";
import { readKeypair } from "./sponsor-keys.server";
import { solanaSend } from "./submission.server";
import { encodeWireTransaction, signersOf } from "./wire-transaction";

const base58Decoder = getBase58Decoder();

const treasuryOf = (
  rpc: SolanaRpc,
  sponsor: SolanaSponsor,
  treasury: SolanaSponsor,
): GrantTreasury => ({
  address: Schema.decodeSync(AccountAddress)(treasury.address),
  submitGrant: solanaSend(rpc),
  sealGrant: Effect.fn("Chain.sealGrant")(function* (
    recipient: AccountAddress,
    amount: PositiveAmount,
  ) {
    const window = yield* draftWindowFor(rpc, computeUnitLimits.payment);

    const messageBytes = grantMessage({
      ...window,
      sponsor: sponsor.address,
      treasury: treasury.address,
      recipient: address(recipient),
      amount,
    });

    const sponsorSignature = sponsor.sign(messageBytes);

    const signatures = signersOf(messageBytes).map((signer) =>
      signer === sponsor.address
        ? sponsorSignature
        : treasury.sign(messageBytes),
    );

    const now = yield* Clock.currentTimeMillis;

    return new Sealed({
      envelope: encodeSealedEnvelope({
        lastValidBlockHeight: window.lastValidBlockHeight,
        draftedSlot: window.draftedSlot,
        transactionBytes: encodeWireTransaction({ signatures, messageBytes }),
      }),
      hash: base58Decoder.decode(sponsorSignature),
      expiresAt: DateTime.makeUnsafe(
        (Math.floor(now / 1000) + solanaProfile.draftTiming.lifetime) * 1000,
      ),
    });
  }),
});

export const solanaGrantChain = (
  rpc: SolanaRpc,
  sponsor: SolanaSponsor,
  treasurySecret: Option.Option<Redacted.Redacted<string>>,
): GrantChain => ({
  grantTreasury: treasurySecret.pipe(
    Option.flatMap(readKeypair),
    Option.map(solanaSponsor),
    Option.filter((treasury) => treasury.address !== sponsor.address),
    Option.map((treasury) => treasuryOf(rpc, sponsor, treasury)),
  ),
});
