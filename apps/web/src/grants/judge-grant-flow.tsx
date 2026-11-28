import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import type {
  Amount,
  ClaimGrantOutcome,
  DeviceOverview,
  GrantPending,
  GrantReceived,
  SavedOutcome,
  WalletClient,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { PasskeyBrowserGate } from "@/browser/passkey-browser-gate";
import { BrandLogo } from "@/components/brand-logo";
import { FlowerAvatar } from "@/components/flower-avatar";
import { Screen, ScreenNote, ScreenStatus } from "@/components/screen";
import { LanguageSwitch } from "@/locale/language-switch";
import { amountLabel } from "@/send/money";
import { type Answer, useWalletTask } from "@/send/use-wallet-task";
import { walletEffects } from "@/wallet";
import { EnrollmentFlow } from "@/wallet/enrollment-flow";
import {
  HumanCheckWidget,
  useHumanCheckStatus,
} from "@/wallet/human-check-widget";
import { RestoreFlow } from "@/wallet/restore-flow";
import { SessionConfirmation } from "@/wallet/session-confirmation";

import {
  GrantActions,
  GrantHero,
  GrantMeter,
  GrantNotes,
  GrantSplit,
} from "./grant-hero";
import {
  type GrantAction,
  type GrantOffer,
  type GrantScreen,
  type GrantTerms,
  claimNext,
  grantOffer,
  ownNext,
} from "./grant-outcomes";
import { grantEffects } from "./grants";
import { onwardShare } from "./onward-share";

import { m } from "@/paraglide/messages";

interface Holder {
  readonly username: string;
  readonly opened: boolean;
}

type JudgeStep = Data.TaggedEnum<{
  Reading: {};
  OwnSessionNeeded: {};
  Offered: {
    readonly offer: GrantOffer;
    readonly holder: Option.Option<Holder>;
    readonly problem: Option.Option<string>;
  };
  Enrolling: { readonly terms: GrantTerms };
  Restoring: { readonly terms: GrantTerms };
  Claiming: {
    readonly terms: GrantTerms;
    readonly username: string;
    readonly walletReady: boolean;
    readonly attempt: number;
  };
  ClaimSessionNeeded: {
    readonly terms: GrantTerms;
    readonly username: string;
    readonly walletReady: boolean;
    readonly attempt: number;
  };
  Following: { readonly grant: GrantPending; readonly username: string };
  Received: {
    readonly grant: GrantReceived;
    readonly username: string;
    readonly balance: Option.Option<Amount>;
  };
  Halted: {
    readonly outcome: string;
    readonly screen: GrantScreen;
    readonly retry: Option.Option<ClaimAttempt>;
  };
}>;

const JudgeStep = Data.taggedEnum<JudgeStep>();

interface ClaimAttempt {
  readonly terms: GrantTerms;
  readonly username: string;
  readonly walletReady: boolean;
  readonly attempt: number;
}

const followPause = 2_000;

type ClaimAnswer = Answer<ClaimGrantOutcome>;

const holderOf = (saved: Answer<SavedOutcome>): Option.Option<Holder> =>
  Predicate.isTagged(saved, "SavedWallet")
    ? Option.some({ username: saved.username, opened: saved.openingApproved })
    : Option.none();

const balanceOf = (
  overview: Answer<DeviceOverview>,
  grant: GrantReceived,
): Option.Option<Amount> =>
  Predicate.isTagged(overview, "Holding")
    ? Option.fromNullishOr(
        overview.balances.find((held) => held.asset.id === grant.asset.id),
      ).pipe(Option.map((held) => held.amount))
    : Option.none();

export function JudgeGrantFlow({
  walletClient,
}: {
  walletClient: WalletClient;
}) {
  const task = useWalletTask();
  const [step, setStep] = useState<JudgeStep>(JudgeStep.Reading());

  const receive = (grant: GrantReceived, username: string) =>
    task.run(walletEffects.overview(), (overview) =>
      setStep(
        JudgeStep.Received({
          grant,
          username,
          balance: balanceOf(overview, grant),
        }),
      ),
    );

  const offer = (
    holder: Option.Option<Holder>,
    problem: Option.Option<string> = Option.none(),
  ) =>
    task.run(grantEffects.availability(), (availability) =>
      setStep(
        JudgeStep.Offered({ offer: grantOffer(availability), holder, problem }),
      ),
    );

  const read = () => {
    setStep(JudgeStep.Reading());
    task.run(walletEffects.saved(), (saved) => {
      const holder = holderOf(saved);

      if (Option.isNone(holder) || !holder.value.opened) {
        offer(holder);

        return;
      }

      const { username } = holder.value;

      task.run(grantEffects.own(), (own) =>
        Match.valueTags(ownNext(own), {
          Follow: ({ grant }) =>
            setStep(JudgeStep.Following({ grant, username })),
          Receive: ({ grant }) => receive(grant, username),
          ConfirmSession: () => setStep(JudgeStep.OwnSessionNeeded()),
          Offer: () => offer(holder),
        }),
      );
    });
  };

  useEffect(read, []);

  const claimFor = (terms: GrantTerms, walletReady: boolean) => {
    task.run(walletEffects.saved(), (saved) => {
      const holder = holderOf(saved);

      if (Option.isNone(holder) || !holder.value.opened) {
        setStep(JudgeStep.Enrolling({ terms }));

        return;
      }

      setStep(
        JudgeStep.Claiming({
          terms,
          username: holder.value.username,
          walletReady,
          attempt: 0,
        }),
      );
    });
  };

  const begin = (terms: GrantTerms, holder: Option.Option<Holder>) =>
    Option.exists(holder, (found) => found.opened)
      ? claimFor(terms, false)
      : setStep(JudgeStep.Enrolling({ terms }));

  const answerClaim = (attempt: ClaimAttempt) => (outcome: ClaimAnswer) =>
    Match.valueTags(claimNext(outcome, attempt.walletReady), {
      Follow: ({ grant }) =>
        setStep(JudgeStep.Following({ grant, username: attempt.username })),
      Receive: ({ grant }) => receive(grant, attempt.username),
      ConfirmSession: () => setStep(JudgeStep.ClaimSessionNeeded(attempt)),
      OpenWallet: () => setStep(JudgeStep.Enrolling({ terms: attempt.terms })),
      Refused: () =>
        offer(
          Option.some({ username: attempt.username, opened: true }),
          Option.some(m.grant_human_check_refused()),
        ),
      Halt: ({ outcome: tag, screen }) =>
        setStep(
          JudgeStep.Halted({
            outcome: tag,
            screen,
            retry: Option.some({ ...attempt, attempt: attempt.attempt + 1 }),
          }),
        ),
    });

  const act = (action: GrantAction, retry: Option.Option<ClaimAttempt>) =>
    Match.value(action).pipe(
      Match.when("refresh", () => read()),
      Match.when("claim", () =>
        Option.match(retry, {
          onNone: read,
          onSome: (attempt) => setStep(JudgeStep.Claiming(attempt)),
        }),
      ),
      Match.when("explore", () => undefined),
      Match.when("wallet", () => undefined),
      Match.exhaustive,
    );

  return Match.valueTags(step, {
    Reading: () => (
      <Screen>
        <JudgeHeader />
        <p role="status" className="sr-only">
          {m.grant_checking()}
        </p>
      </Screen>
    ),
    OwnSessionNeeded: () => (
      <Screen>
        <JudgeHeader />
        <SessionConfirmation client={walletClient} onConfirmed={read} />
      </Screen>
    ),
    Offered: ({ offer: shown, holder, problem }) =>
      Match.valueTags(shown, {
        Open: ({ terms, available }) => (
          <GrantOfferScreen
            terms={terms}
            available={available}
            holder={holder}
            problem={problem}
            onClaim={() => begin(terms, holder)}
            onRestore={() => setStep(JudgeStep.Restoring({ terms }))}
          />
        ),
        Closed: ({ outcome, screen }) => (
          <GrantStatusScreen
            outcome={outcome}
            screen={screen}
            onAct={(action) => act(action, Option.none())}
          />
        ),
      }),
    Enrolling: ({ terms }) => (
      <PasskeyBrowserGate>
        <EnrollmentFlow
          title={m.grant_title()}
          incoming={m.grant_incoming({
            amount: amountLabel(terms.amount, terms.asset),
          })}
          back={() => ({ onClick: read })}
          walletClient={walletClient}
          onEnrolled={() => claimFor(terms, true)}
          onOpened={() => claimFor(terms, true)}
          onRestore={() => setStep(JudgeStep.Restoring({ terms }))}
        />
      </PasskeyBrowserGate>
    ),
    Restoring: ({ terms }) => (
      <PasskeyBrowserGate>
        <RestoreFlow
          walletClient={walletClient}
          back={{ onClick: read }}
          onRestored={() => claimFor(terms, true)}
        />
      </PasskeyBrowserGate>
    ),
    Claiming: (attempt) => (
      <GrantClaimScreen
        key={attempt.attempt}
        attempt={attempt}
        onAnswer={answerClaim(attempt)}
      />
    ),
    ClaimSessionNeeded: (attempt) => (
      <>
        <GrantWorkingScreen
          label={m.grant_sending_to({ username: attempt.username })}
          amount={amountLabel(attempt.terms.amount, attempt.terms.asset)}
        />
        <SessionConfirmation
          client={walletClient}
          onConfirmed={() =>
            setStep(
              JudgeStep.Claiming({ ...attempt, attempt: attempt.attempt + 1 }),
            )
          }
        />
      </>
    ),
    Following: ({ grant, username }) => (
      <GrantFollowScreen
        grant={grant}
        username={username}
        onReceived={(received) => receive(received, username)}
        onReleased={read}
      />
    ),
    Received: ({ grant, username, balance }) => (
      <GrantReceivedScreen
        grant={grant}
        username={username}
        balance={balance}
      />
    ),
    Halted: ({ outcome, screen, retry }) => (
      <GrantStatusScreen
        outcome={outcome}
        screen={screen}
        onAct={(action) => act(action, retry)}
      />
    ),
  });
}

function JudgeHeader({ action }: { action?: React.ReactNode }) {
  return (
    <header className="flex h-14 items-center gap-2 px-3">
      <div className="flex-1" />
      <BrandLogo />
      <div className="flex flex-1 justify-end">{action}</div>
    </header>
  );
}

function GrantOfferScreen({
  terms,
  available,
  holder,
  problem,
  onClaim,
  onRestore,
}: {
  terms: GrantTerms;
  available: number;
  holder: Option.Option<Holder>;
  problem: Option.Option<string>;
  onClaim: () => void;
  onRestore: () => void;
}) {
  const claimsHere = Option.filter(holder, (found) => found.opened);

  return (
    <Screen>
      <JudgeHeader action={<LanguageSwitch />} />
      <main data-testid="grant-offer" className="flex flex-1 flex-col px-5">
        <GrantHero
          motion="bloom"
          label={m.grant_offer_label()}
          amount={amountLabel(terms.amount, terms.asset)}
        >
          <p className="text-body text-balance text-muted-foreground">
            {m.grant_offer_split()}
          </p>
          <GrantSplit asset={terms.asset} amount={terms.amount} />
          <GrantMeter available={available} total={terms.total} />
          <GrantNotes />
          {Option.isSome(problem) ? (
            <p role="alert" className="text-body text-destructive">
              {problem.value}
            </p>
          ) : null}
        </GrantHero>
      </main>
      <GrantActions>
        {Option.match(claimsHere, {
          onNone: () => (
            <>
              <Button
                className="w-full"
                data-testid="claim-grant"
                onClick={onClaim}
              >
                {m.grant_claim_in_orchid()}
              </Button>
              {Option.isNone(holder) ? (
                <Button
                  className="w-full"
                  variant="ghost"
                  data-testid="claim-grant-restore"
                  onClick={onRestore}
                >
                  {m.welcome_have_account()}
                </Button>
              ) : null}
            </>
          ),
          onSome: ({ username }) => (
            <Button
              className="w-full"
              data-testid="claim-grant"
              onClick={onClaim}
            >
              <FlowerAvatar username={username} size="sm" />
              {m.grant_claim_as({ username })}
            </Button>
          ),
        })}
      </GrantActions>
    </Screen>
  );
}

function GrantClaimScreen({
  attempt,
  onAnswer,
}: {
  attempt: ClaimAttempt;
  onAnswer: (outcome: ClaimAnswer) => void;
}) {
  const status = useHumanCheckStatus();
  const fired = useRef(false);
  const task = useWalletTask();

  useEffect(() => {
    if (status !== "ready" || fired.current) return;

    fired.current = true;
    task.run(grantEffects.claim(), onAnswer);
  }, [status]);

  return (
    <>
      <GrantWorkingScreen
        label={m.grant_sending_to({ username: attempt.username })}
        amount={amountLabel(attempt.terms.amount, attempt.terms.asset)}
      />
      <HumanCheckWidget quiet />
    </>
  );
}

function GrantWorkingScreen({
  label,
  amount,
  note,
}: {
  label: string;
  amount: string;
  note?: string;
}) {
  return (
    <Screen>
      <JudgeHeader />
      <main role="status" className="flex flex-1 flex-col px-5">
        <GrantHero motion="breathe" label={label} amount={amount}>
          {note === undefined ? null : <ScreenNote>{note}</ScreenNote>}
        </GrantHero>
      </main>
      <GrantActions />
    </Screen>
  );
}

function GrantFollowScreen({
  grant,
  username,
  onReceived,
  onReleased,
}: {
  grant: GrantPending;
  username: string;
  onReceived: (grant: GrantReceived) => void;
  onReleased: () => void;
}) {
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const look = () => {
      void Effect.runPromise(grantEffects.own()).then((own) => {
        if (!current) return;

        if (Predicate.isTagged(own, "GrantReceived")) {
          onReceived(own);

          return;
        }

        if (
          Predicate.isTagged(own, "GrantNotClaimed") ||
          Predicate.isTagged(own, "NoGrantCampaign")
        ) {
          onReleased();

          return;
        }

        timer = setTimeout(look, followPause);
      });
    };

    timer = setTimeout(look, followPause);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [grant.id]);

  return (
    <GrantWorkingScreen
      label={m.grant_arriving({ username })}
      amount={amountLabel(grant.amount, grant.asset)}
      note={m.grant_arriving_note()}
    />
  );
}

function GrantReceivedScreen({
  grant,
  username,
  balance,
}: {
  grant: GrantReceived;
  username: string;
  balance: Option.Option<Amount>;
}) {
  const onward = Option.filter(onwardShare(grant.amount), (share) =>
    Option.exists(balance, (held) => held >= share.onward),
  );

  return (
    <Screen>
      <JudgeHeader />
      <main data-testid="grant-received" className="flex flex-1 flex-col px-5">
        <GrantHero
          motion="flourish"
          label={m.grant_received_label({ username })}
          amount={m.grant_received({
            amount: amountLabel(grant.amount, grant.asset),
          })}
        >
          {Option.match(balance, {
            onNone: () => null,
            onSome: (held) => (
              <p
                data-testid="grant-balance"
                className="rounded-full bg-secondary px-4 py-1.5 text-label tabular-nums"
              >
                {m.grant_balance({ amount: amountLabel(held, grant.asset) })}
              </p>
            ),
          })}
          {Option.isSome(onward) ? (
            <>
              <GrantSplit asset={grant.asset} amount={grant.amount} passing />
              <ScreenNote>{m.grant_pass_on_note()}</ScreenNote>
            </>
          ) : null}
        </GrantHero>
      </main>
      <GrantActions>
        {Option.match(onward, {
          onNone: () => null,
          onSome: (share) => (
            <Button
              className="w-full"
              nativeButton={false}
              render={
                <Link
                  to="/send/$asset"
                  params={{ asset: grant.asset.id }}
                  search={{ link: `${share.onward}` }}
                  data-testid="pass-on-grant"
                />
              }
            >
              {m.grant_pass_on({
                amount: amountLabel(share.onward, grant.asset),
              })}
            </Button>
          ),
        })}
        <Button
          className="w-full"
          variant={Option.isSome(onward) ? "secondary" : "default"}
          nativeButton={false}
          render={<Link to="/home" data-testid="open-wallet" />}
        >
          {m.grant_open_wallet()}
        </Button>
      </GrantActions>
    </Screen>
  );
}

function GrantStatusScreen({
  outcome,
  screen,
  onAct,
}: {
  outcome: string;
  screen: GrantScreen;
  onAct: (action: GrantAction) => void;
}) {
  const openWallet = (
    <Button
      className="w-full"
      variant={screen.action === "wallet" ? "default" : "secondary"}
      nativeButton={false}
      render={<Link to="/home" data-testid="open-wallet" />}
    >
      {m.grant_open_wallet()}
    </Button>
  );

  return (
    <Screen>
      <JudgeHeader action={<LanguageSwitch />} />
      <ScreenStatus
        title={screen.title}
        data-testid="grant-outcome"
        data-outcome={outcome}
      >
        <ScreenNote>{screen.message}</ScreenNote>
      </ScreenStatus>
      <GrantActions>
        {Match.value(screen.action).pipe(
          Match.when("refresh", () => (
            <Button
              className="w-full"
              data-testid="grant-action"
              onClick={() => onAct("refresh")}
            >
              {m.grant_refresh()}
            </Button>
          )),
          Match.when("claim", () => (
            <Button
              className="w-full"
              data-testid="grant-action"
              onClick={() => onAct("claim")}
            >
              {m.common_retry()}
            </Button>
          )),
          Match.when("explore", () => (
            <Button
              className="w-full"
              nativeButton={false}
              render={<Link to="/" data-testid="grant-action" />}
            >
              {m.grant_explore()}
            </Button>
          )),
          Match.when("wallet", () => openWallet),
          Match.exhaustive,
        )}
        {screen.walletReady && screen.action !== "wallet" ? openWallet : null}
      </GrantActions>
    </Screen>
  );
}
