import { cn } from "@workspace/ui/lib/utils";

import { OrchidBloom } from "@/components/orchid-bloom";
import { ScreenActions } from "@/components/screen";

import { m } from "@/paraglide/messages";

type GrantMotion = "bloom" | "flourish" | "breathe" | "rest";

type HeroStyle = React.CSSProperties & {
  "--glow-delay": string;
  "--reveal-delay": string;
};

type TickStyle = React.CSSProperties & { "--tick": string };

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

export function GrantMeter({
  available,
  total,
}: {
  available: number;
  total: number;
}) {
  const claimed = total - available;

  return (
    <div className="flex w-full max-w-60 flex-col items-center gap-1.5">
      <div
        aria-hidden="true"
        data-testid="grant-meter"
        data-available={available}
        className="flex h-2 w-full items-end gap-0.5"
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

export function GrantFinePrint() {
  return (
    <p className="text-center text-caption text-balance text-muted-foreground">
      {m.grant_offer_fine_print()}
    </p>
  );
}

export function GrantActions({ children }: { children?: React.ReactNode }) {
  return (
    <ScreenActions>
      <div className="flex w-full flex-col justify-end gap-2">{children}</div>
    </ScreenActions>
  );
}
