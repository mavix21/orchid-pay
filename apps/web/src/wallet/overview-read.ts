import { useMemo } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { AccountAddress } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  sessionPrefetch,
  sessionWallet,
  useDeviceRead,
} from "@/wallet/session-prefetch";
import {
  PrefetchedOverview,
  ShownOverview,
  overviewOnDevice,
  prefetchOverview,
} from "@/wallet/session-reads";
import { shownOverview } from "@/wallet/shown-overview";

const OverviewPrefetch = Schema.Struct({
  address: AccountAddress,
  overview: PrefetchedOverview,
});

type OverviewPrefetch = typeof OverviewPrefetch.Type;

const DeviceOverviewRead = Schema.TaggedStruct("DeviceOverviewRead", {
  overview: ShownOverview,
});

const SessionOverviewRead = Schema.TaggedStruct("SessionOverviewRead", {
  prefetched: Schema.OptionFromNullOr(OverviewPrefetch),
  shown: Schema.OptionFromNullOr(ShownOverview),
});

const OverviewRead = Schema.Union([SessionOverviewRead, DeviceOverviewRead]);

const encodeOverviewRead = Schema.encodeSync(OverviewRead);
const decodeOverviewRead = Schema.decodeSync(OverviewRead);

const readForSession = async () => {
  const prefetched = await Effect.runPromise(
    sessionWallet.pipe(
      Effect.flatMap(({ address }) =>
        prefetchOverview(address).pipe(
          Effect.map((overview) => ({ address, overview })),
        ),
      ),
      Effect.option,
    ),
  );

  const shown = Option.filter(
    Option.map(prefetched, ({ overview }) => overview),
    (overview) => Predicate.isTagged(overview, "Holding"),
  );

  return encodeOverviewRead(SessionOverviewRead.make({ prefetched, shown }));
};

export function overviewRead() {
  const prefetchedOverview = sessionPrefetch<OverviewPrefetch>();

  const readOnDevice = async () =>
    encodeOverviewRead(
      DeviceOverviewRead.make({
        overview: shownOverview(
          await overviewOnDevice(prefetchedOverview.take()),
        ),
      }),
    );

  const read = createIsomorphicFn().server(readForSession).client(readOnDevice);

  function useShownOverview(
    routeId: string,
    loaded: typeof OverviewRead.Encoded,
  ): Option.Option<typeof ShownOverview.Type> {
    const decoded = useMemo(() => decodeOverviewRead(loaded), [loaded]);

    const pending = useMemo(
      () =>
        Predicate.isTagged(decoded, "SessionOverviewRead")
          ? Option.some(decoded.prefetched)
          : Option.none(),
      [decoded],
    );

    useDeviceRead(routeId, prefetchedOverview, pending);

    return Predicate.isTagged(decoded, "SessionOverviewRead")
      ? decoded.shown
      : Option.some(decoded.overview);
  }

  return { read, useShownOverview };
}
