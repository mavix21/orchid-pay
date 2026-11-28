import { makeGrantEffects } from "@workspace/wallet";

import { grantPort } from "@/grants/grants.functions";
import { deviceKeyStore } from "@/wallet/client";

export const grantEffects = makeGrantEffects(grantPort, deviceKeyStore);
