import { useSyncExternalStore } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { deviceMayHoldWallet } from "@workspace/wallet";
import * as Data from "effect/Data";

import { markWalletOnDevice } from "./wallet-cookie";

export async function mayHoldWallet() {
  const mayHold = await deviceMayHoldWallet();

  if (!mayHold) markWalletOnDevice(false);

  return mayHold;
}

export type LoadReading<A> = Data.TaggedEnum<{
  Reading: {};
  Read: { readonly value: A };
  Unread: {};
}>;

interface LoadReadingDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: LoadReading<this["A"]>;
}

const LoadReading = Data.taggedEnum<LoadReadingDefinition>();

export interface PageLoadRead<A> {
  readonly subscribe: (onChange: () => void) => () => void;
  readonly current: () => LoadReading<A>;
  readonly settled: Promise<void>;
  readonly expire: () => void;
}

const unread: LoadReading<never> = LoadReading.Unread();

export function readOnPageLoad<A>(read: () => Promise<A>): PageLoadRead<A> {
  const listeners = new Set<() => void>();
  let reading: LoadReading<A> = unread;
  let readAt = "";
  let expired = false;

  const start = createIsomorphicFn()
    .server(() => Promise.resolve())
    .client(() => {
      readAt = window.location.href;
      reading = LoadReading.Reading();

      return read().then((value) => {
        if (expired) return;

        reading = LoadReading.Read({ value });
        listeners.forEach((onChange) => onChange());
      });
    });

  const settled = start();

  return {
    settled,
    expire: () => {
      expired = true;
      reading = unread;
    },
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
    current: createIsomorphicFn()
      .server((): LoadReading<A> => unread)
      .client(() => (window.location.href === readAt ? reading : unread)),
  };
}

export const usePageLoadRead = <A, B>(
  read: PageLoadRead<A>,
  answer: (reading: LoadReading<A>) => B,
) =>
  useSyncExternalStore(
    read.subscribe,
    () => answer(read.current()),
    () => answer(unread),
  );
