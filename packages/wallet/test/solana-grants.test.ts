import { expect, it } from "@effect/vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getTransferCheckedInstruction,
} from "@solana-program/token";
import {
  type Address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getAddressDecoder,
  getAddressEncoder,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { USDC_MINT_ADDRESS } from "@workspace/orchid-links";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AccountAddress, PositiveAmount } from "../src/contract";
import { decodeSealedEnvelope } from "../src/solana/envelope-codec";
import { computeUnitLimits } from "../src/solana/envelope-drafts";
import { solanaGrantChain } from "../src/solana/grant-chain.server";
import type { SolanaRpc } from "../src/solana/rpc.server";
import { solanaSponsor } from "../src/solana/seal.server";
import {
  decodeWireTransaction,
  holderOf,
} from "../src/solana/wire-transaction";

const addressDecoder = getAddressDecoder();
const addressEncoder = getAddressEncoder();

const keypairOf = (byte: number) => {
  const seed = new Uint8Array(32).fill(byte);

  return concatBytes(seed, ed25519.getPublicKey(seed));
};

const sponsor = solanaSponsor(keypairOf(1));
const treasuryKeypair = keypairOf(2);
const treasury = addressDecoder.decode(treasuryKeypair.slice(32));
const recipient = addressDecoder.decode(keypairOf(3).slice(32));
const latest = addressDecoder.decode(new Uint8Array(32).fill(7));
const amount = Schema.decodeSync(PositiveAmount)("1000000");

const rpc: SolanaRpc = {
  call: (method, _params, result) =>
    Schema.decodeUnknownEffect(result)(
      method === "getLatestBlockhash"
        ? {
            context: { slot: 41 },
            value: { blockhash: latest, lastValidBlockHeight: 190 },
          }
        : [],
    ).pipe(Effect.orDie),
  attempt: (method, _params, result) =>
    Schema.decodeUnknownEffect(result)([]).pipe(Effect.orDie),
};

const officialUsdcAccount = async (owner: Address) => {
  const [account] = await findAssociatedTokenPda({
    owner,
    mint: USDC_MINT_ADDRESS,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  return account;
};

const treasuryAccount = await officialUsdcAccount(treasury);
const recipientAccount = await officialUsdcAccount(recipient);

const officialGrantMessage = compileTransaction(
  pipe(
    createTransactionMessage({ version: 0 }),
    (current) => setTransactionMessageFeePayer(sponsor.address, current),
    (current) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: blockhash(latest), lastValidBlockHeight: 190n },
        current,
      ),
    (current) =>
      setTransactionMessageComputeUnitLimit(computeUnitLimits.payment, current),
    (current) => setTransactionMessageComputeUnitPrice(0n, current),
    (current) =>
      appendTransactionMessageInstructions(
        [
          getTransferCheckedInstruction({
            source: treasuryAccount,
            mint: USDC_MINT_ADDRESS,
            destination: recipientAccount,
            authority: createNoopSigner(treasury),
            amount,
            decimals: 6,
          }),
        ],
        current,
      ),
  ),
).messageBytes;

it.effect(
  "seals a grant as one transfer from the treasury to the wallet's USDC account, paid by the sponsor and signed by both",
  () =>
    Effect.gen(function* () {
      const grants = solanaGrantChain(
        rpc,
        sponsor,
        Option.some(Redacted.make(base58.encode(treasuryKeypair))),
      );

      const treasuryChain = Option.getOrThrow(grants.grantTreasury);

      expect(treasuryChain.address).toBe(treasury);

      const sealed = yield* treasuryChain.sealGrant(
        Schema.decodeSync(AccountAddress)(recipient),
        amount,
      );

      const { transactionBytes, lastValidBlockHeight } = Option.getOrThrow(
        decodeSealedEnvelope(sealed.envelope),
      );

      const { signatures, messageBytes } =
        decodeWireTransaction(transactionBytes);

      expect(new Uint8Array(messageBytes)).toEqual(
        new Uint8Array(officialGrantMessage),
      );
      expect(lastValidBlockHeight).toBe(190n);
      expect(holderOf(transactionBytes)).toBe(treasury);
      expect(sealed.hash).toBe(
        base58.encode(new Uint8Array(signatures[0] ?? [])),
      );
      expect(
        [sponsor.address, treasury].map((signer, index) =>
          ed25519.verify(
            new Uint8Array(signatures[index] ?? []),
            new Uint8Array(messageBytes),
            new Uint8Array(addressEncoder.encode(signer)),
          ),
        ),
      ).toEqual([true, true]);
    }),
);

it.each([
  ["the sponsor's key", base58.encode(keypairOf(1))],
  ["an unreadable key", "not-a-keypair"],
])("offers no treasury for %s", (_name, secret) => {
  expect(
    solanaGrantChain(rpc, sponsor, Option.some(Redacted.make(secret)))
      .grantTreasury,
  ).toEqual(Option.none());
});
