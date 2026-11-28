import { ArrowRightIcon, FlaskConicalIcon, HandCoinsIcon } from "lucide-react";
import { cn } from "@workspace/ui/lib/utils";
import type { Asset, PositiveAmount } from "@workspace/wallet";
import * as Option from "effect/Option";

import { OrchidBloom } from "@/components/orchid-bloom";
import { ScreenActions } from "@/components/screen";
import { amountLabel } from "@/send/money";

import { onwardShare } from "./onward-share";

import { m } from "@/paraglide/messages";

type GrantMotion = "bloom" | "flourish" | "breathe" | "rest";

type HeroStyle = React.CSSProperties & {
  "--glow-delay": string;
  "--reveal-delay": string;
};

type TickStyle = React.CSSProperties & { "--tick": string };

type PartStyle = React.CSSProperties & { "--part-shift": string };

export function GrantHero({
  motion,
  label,
  amount,
  children,
}: {
  motion: GrantMotion;
  label: string;
  amount: string;
  children?: React.ReactNode;
}) {
  const celebrates = motion === "bloom" || motion === "flourish";

  const style: HeroStyle = {
    "--glow-delay": motion === "bloom" ? "1.15s" : "0.05s",
    "--reveal-delay": motion === "bloom" ? "1.3s" : "0.25s",
  };

  return (
    <section
      className="flex flex-1 flex-col items-center justify-center gap-5 py-4 text-center"
      style={style}
    >
      <div className={cn("relative", motion === "bloom" && "orchid-fall")}>
        <div
          aria-hidden="true"
          className={cn(
            "orchid-glow absolute -inset-1/4 rounded-full",
            celebrates && "orchid-glow-in",
          )}
        />
        <OrchidBloom motion={motion} className="relative size-36 md:size-40" />
      </div>
      <div
        className={cn(
          "flex w-full flex-col items-center gap-1",
          celebrates && "orchid-reveal",
        )}
      >
        <p className="text-label text-muted-foreground">{label}</p>
        <p className="font-display text-display">{amount}</p>
      </div>
      {children === undefined ? null : (
        <div
          className={cn(
            "flex w-full flex-col items-center gap-4",
            celebrates && "orchid-reveal",
          )}
        >
          {children}
        </div>
      )}
    </section>
  );
}

export function GrantSplit({
  asset,
  amount,
  passing = false,
}: {
  asset: Asset;
  amount: PositiveAmount;
  passing?: boolean;
}) {
  const shift: PartStyle = { "--part-shift": "1.5rem" };

  return Option.match(onwardShare(amount), {
    onNone: () => null,
    onSome: (share) => (
      <div
        data-testid="grant-split"
        className="grid w-full max-w-xs grid-cols-2 gap-1.5 text-left"
      >
        <div className="flex flex-col gap-0.5 rounded-l-2xl rounded-r-md bg-secondary px-4 py-3">
          <span className="text-caption text-muted-foreground">
            {m.grant_split_keep()}
          </span>
          <span className="text-label tabular-nums">
            {amountLabel(share.kept, asset)}
          </span>
        </div>
        <div
          style={shift}
          className={cn(
            "grant-part-in flex flex-col gap-0.5 rounded-l-md rounded-r-2xl border border-dashed border-primary/60 px-4 py-3",
            passing && "border-solid bg-primary text-primary-foreground",
          )}
        >
          <span
            className={cn(
              "flex items-center gap-1 text-caption",
              passing ? "text-primary-foreground/80" : "text-primary",
            )}
          >
            {m.grant_split_pass()}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </span>
          <span className="text-label tabular-nums">
            {amountLabel(share.onward, asset)}
          </span>
        </div>
      </div>
    ),
  });
}

export function GrantMeter({
  available,
  total,
}: {
  available: number;
  total: number;
}) {
  const claimed = total - available;

  return (
    <div className="flex w-full max-w-xs flex-col gap-2">
      <div
        aria-hidden="true"
        data-testid="grant-meter"
        data-available={available}
        className="flex h-5 items-end gap-0.5"
      >
        {Array.from({ length: total }, (_, index) => {
          const style: TickStyle = { "--tick": `${index}` };

          return (
            <span
              key={index}
              style={style}
              className={cn(
                "grant-tick-in flex-1 rounded-full",
                index < claimed ? "h-2/5 bg-muted" : "h-full bg-primary",
              )}
            />
          );
        })}
      </div>
      <p className="text-caption text-muted-foreground tabular-nums">
        {m.grant_left({ available, total })}
      </p>
    </div>
  );
}

export function GrantNotes() {
  return (
    <ul className="flex w-full max-w-xs flex-col gap-2 text-left text-caption text-muted-foreground">
      <li className="flex items-start gap-2">
        <FlaskConicalIcon
          aria-hidden="true"
          className="mt-px size-4 shrink-0 text-icon-muted"
        />
        {m.grant_note_testing()}
      </li>
      <li className="flex items-start gap-2">
        <HandCoinsIcon
          aria-hidden="true"
          className="mt-px size-4 shrink-0 text-icon-muted"
        />
        {m.grant_note_fees()}
      </li>
    </ul>
  );
}

export function GrantActions({ children }: { children?: React.ReactNode }) {
  return (
    <ScreenActions>
      <div className="flex w-full flex-col justify-end gap-2">{children}</div>
    </ScreenActions>
  );
}
