import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type {
  AccountAddress,
  GrantAvailability,
  GrantClaimStep,
  GrantPort,
  HumanCheckToken,
  OwnGrantStep,
  WalletUnavailable,
} from "../contract";
import type { KeyStore, KeyStoreUnavailable } from "./key-store";
import { NoWallet, UnsupportedDevice } from "./outcomes";

type DeviceRefusal = NoWallet | UnsupportedDevice | WalletUnavailable;

export type GrantAvailabilityOutcome = GrantAvailability | WalletUnavailable;

export type ClaimGrantOutcome = GrantClaimStep | DeviceRefusal;

export type OwnGrantOutcome = OwnGrantStep | DeviceRefusal;

export interface GrantEffects {
  availability(): Effect.Effect<GrantAvailabilityOutcome>;
  claim(
    humanCheck: Option.Option<HumanCheckToken>,
  ): Effect.Effect<ClaimGrantOutcome>;
  own(): Effect.Effect<OwnGrantOutcome>;
}

const settled = <A>(
  program: Effect.Effect<A, KeyStoreUnavailable | WalletUnavailable>,
) =>
  program.pipe(
    Effect.catchTag("KeyStoreUnavailable", () =>
      Effect.succeed(new UnsupportedDevice()),
    ),
    Effect.catch((failure) => Effect.succeed(failure)),
  );

export function makeGrantEffects(
  port: GrantPort,
  keyStore: KeyStore,
): GrantEffects {
  const asClaimant = <A>(
    ask: (address: AccountAddress) => Effect.Effect<A, WalletUnavailable>,
  ) =>
    settled(
      Effect.gen(function* () {
        const saved = yield* keyStore.readPublic();

        if (Option.isNone(saved)) return new NoWallet();

        return yield* ask(saved.value.address);
      }),
    );

  return {
    availability: () =>
      port
        .grantAvailability()
        .pipe(Effect.catch((failure) => Effect.succeed(failure))),
    claim: (humanCheck) =>
      asClaimant((address) => port.claimGrant(address, humanCheck)),
    own: () => asClaimant((address) => port.ownGrant(address)),
  };
}
