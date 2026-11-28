import { createServerFn } from "@tanstack/react-start";
import {
  AccountAddress,
  GrantAvailability,
  GrantClaimStep,
  type GrantPort,
  HumanCheckToken,
  OwnGrantStep,
} from "@workspace/wallet";
import { Wallet } from "@workspace/wallet/server";
import * as Schema from "effect/Schema";
import { answerWallet, publicly, speakingFor } from "../server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

const AvailabilityCall = Schema.Struct({});

const ClaimCall = Schema.Struct({
  address: AccountAddress,
  humanCheck: Schema.OptionFromNullOr(HumanCheckToken),
});

const OwnGrantCall = Schema.Struct({ address: AccountAddress });

const availabilityFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AvailabilityCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AvailabilityCall, data, GrantAvailability, () =>
      publicly(Wallet.use((wallet) => wallet.grantAvailability)),
    ),
  );

const claimFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof ClaimCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(ClaimCall, data, GrantClaimStep, (decoded) =>
      speakingFor(
        decoded.address,
        Wallet.use((wallet) =>
          wallet.claimGrant(decoded.address, decoded.humanCheck),
        ),
      ),
    ),
  );

const ownGrantFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof OwnGrantCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(OwnGrantCall, data, OwnGrantStep, (decoded) =>
      speakingFor(
        decoded.address,
        Wallet.use((wallet) => wallet.ownGrant(decoded.address)),
      ),
    ),
  );

export const grantPort: GrantPort = {
  grantAvailability: () =>
    reach(GrantAvailability, AvailabilityCall, {}, availabilityFn),
  claimGrant: (address, humanCheck) =>
    reach(GrantClaimStep, ClaimCall, { address, humanCheck }, claimFn),
  ownGrant: (address) =>
    reach(OwnGrantStep, OwnGrantCall, { address }, ownGrantFn),
};
