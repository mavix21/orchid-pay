import { type GrantEffects, loadFromServer } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { takeHumanCheck } from "@/wallet/human-check";
import { sessionLapse } from "@/wallet/session-lapse";

const loaded = loadFromServer(() => import("./grants-client")).pipe(
  Effect.map((client) => client.grantEffects),
);

const withGrants = <A>(use: (grants: GrantEffects) => Effect.Effect<A>) =>
  loaded.pipe(
    Effect.flatMap(use),
    Effect.catch((failure) => Effect.succeed(failure)),
    Effect.tap((outcome) =>
      Effect.sync(() => {
        if (Predicate.isTagged(outcome, "SessionRequired")) sessionLapse.note();
      }),
    ),
  );

export const grantEffects = {
  availability: () => withGrants((grants) => grants.availability()),
  claim: () =>
    Effect.promise(takeHumanCheck).pipe(
      Effect.flatMap((humanCheck) =>
        withGrants((grants) => grants.claim(humanCheck)),
      ),
    ),
  own: () => withGrants((grants) => grants.own()),
};
