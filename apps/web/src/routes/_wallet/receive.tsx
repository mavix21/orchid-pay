import { XIcon } from "lucide-react";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import { OrchidPending } from "@/components/orchid-pending";
import {
  Screen,
  ScreenActions,
  ScreenNote,
  ScreenStatus,
} from "@/components/screen";
import { TopNav } from "@/components/top-nav";
import { DepositAddress } from "@/receive/deposit-address";
import { type OpeningCopy, OpeningFlow } from "@/wallet/opening-flow";
import { overviewRead } from "@/wallet/overview-read";
import type { ShownOverview } from "@/wallet/session-reads";
import { rendersForSession } from "@/wallet/session-render";
import { UnavailableNotice, unavailableNotice } from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

const depositCopy = (): OpeningCopy => ({
  preparing: m.deposit_preparing(),
  confirming: m.deposit_preparing(),
  title: m.opening_title(),
  explanation: m.deposit_opening_explanation(),
  action: m.opening_action(),
});

const receiveRead = overviewRead();

export const Route = createFileRoute("/_wallet/receive")({
  ssr: rendersForSession,
  pendingMs: 0,
  pendingComponent: ReceivePending,
  loader: () => receiveRead.read(),
  component: Receive,
});

function ReceivePending() {
  return (
    <ReceiveFrame>
      <OrchidPending title={m.deposit_preparing()} />
    </ReceiveFrame>
  );
}

function ReceiveFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.deposit_title()}
        label={m.common_close()}
        icon={<XIcon absoluteStrokeWidth />}
        link={<Link to="/home" />}
      />
      {children}
    </Screen>
  );
}

function Receive() {
  const shown = receiveRead.useShownOverview(Route.id, Route.useLoaderData());

  return Option.match(shown, {
    onNone: () => <ReceivePending />,
    onSome: (overview) => <ShownReceive overview={overview} />,
  });
}

function ShownReceive({ overview }: { overview: typeof ShownOverview.Type }) {
  const router = useRouter();

  const opening = (username: string) => (
    <OpeningFlow
      username={username}
      copy={depositCopy()}
      onOpened={() => void router.invalidate()}
    />
  );

  return (
    <ReceiveFrame>
      {Match.valueTags(overview, {
        Holding: ({ profile }) => <DepositAddress address={profile.address} />,
        NeedsReopening: ({ profile }) => opening(profile.username),
        InvalidAddress: () => (
          <ReceiveUnavailable
            notice={new UnavailableNotice(m.common_stored_key_invalid(), false)}
          />
        ),
        UnsupportedDevice: () => (
          <ReceiveUnavailable
            notice={new UnavailableNotice(m.device_cannot_read_key(), false)}
          />
        ),
        Offline: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        ServerUnreachable: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        LedgerUnreachable: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        ServiceFailed: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        SessionRequired: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        RateLimited: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
        InvalidResponse: (failure) => (
          <ReceiveUnavailable notice={unavailableNotice(failure)} />
        ),
      })}
    </ReceiveFrame>
  );
}

function ReceiveUnavailable({ notice }: { notice: UnavailableNotice }) {
  const router = useRouter();

  return (
    <>
      <ScreenStatus title={m.deposit_unavailable_title()}>
        <ScreenNote>{notice.message}</ScreenNote>
      </ScreenStatus>
      {notice.actionable ? (
        <ScreenActions>
          <Button className="w-full" onClick={() => void router.invalidate()}>
            {m.common_retry()}
          </Button>
        </ScreenActions>
      ) : null}
    </>
  );
}
