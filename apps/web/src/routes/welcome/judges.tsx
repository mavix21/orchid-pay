import { createFileRoute } from "@tanstack/react-router";

import { JudgeGrantFlow } from "@/grants/judge-grant-flow";
import { linkPreviewMeta } from "@/links/link-preview";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/welcome/judges")({
  ssr: false,
  head: () => ({
    meta: linkPreviewMeta({
      title: m.grant_preview_title(),
      description: m.grant_preview_description(),
      path: "/welcome/judges",
      image: "/og-payment-link.png",
    }),
  }),
  component: JudgeGrant,
});

function JudgeGrant() {
  const { walletClient } = Route.useRouteContext();

  return <JudgeGrantFlow walletClient={walletClient} />;
}
