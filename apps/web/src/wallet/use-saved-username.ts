import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import {
  type LoadReading,
  mayHoldWallet,
  readOnPageLoad,
  usePageLoadRead,
} from "@/wallet/device-presence";
import { DeviceFailure, useWalletTask } from "@/send/use-wallet-task";
import { walletEffects } from "@/wallet";

type SavedUsername = {
  readonly read: boolean;
  readonly username: Option.Option<string>;
};

const savedUsername = Effect.promise(mayHoldWallet).pipe(
  Effect.flatMap((mayHold) =>
    mayHold
      ? walletEffects
          .saved()
          .pipe(
            Effect.map((answer) =>
              Predicate.isTagged(answer, "SavedWallet")
                ? Option.some(answer.username)
                : Option.none<string>(),
            ),
          )
      : Effect.succeed(Option.none<string>()),
  ),
);

const presenceOnLoad = readOnPageLoad(mayHoldWallet);

const noSavedWallet: SavedUsername = { read: true, username: Option.none() };

const absentWhenRead = (reading: LoadReading<boolean>) =>
  Match.valueTags(reading, {
    Reading: () => false,
    Read: ({ value: mayHold }) => !mayHold,
    Unread: () => false,
  });

export function useSavedUsername() {
  const task = useWalletTask();

  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const [saved, setSaved] = useState<SavedUsername>({
    read: false,
    username: Option.none(),
  });

  const absentOnLoad = usePageLoadRead(presenceOnLoad, absentWhenRead);

  useEffect(() => {
    task.run(savedUsername, (answer) => {
      presenceOnLoad.expire();
      setSaved({
        read: true,
        username: answer instanceof DeviceFailure ? Option.none() : answer,
      });
    });
  }, [pathname]);

  return !saved.read && absentOnLoad ? noSavedWallet : saved;
}
