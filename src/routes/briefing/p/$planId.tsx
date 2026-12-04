import { createFileRoute } from "@tanstack/react-router";
import { AccountBriefingPage } from "@/app/briefing/account-briefing-page";
import { BRIEFING_LAYOUT_METADATA } from "@/app/briefing/briefing-layout";
import { MapLoading, PRIVATE_PAGE_METADATA } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { loadWithoutBeacon } from "@/app/components/global/cloudflare-analytics";

export const Route = createFileRoute("/briefing/p/$planId")({
  // Paths with codes or plan ids are never seen by the analytics beacon (§16.4).
  beforeLoad: ({ location }) => loadWithoutBeacon(location.href),
  staticData: { pageHead: true },
  head: () => pageHead({ layouts: [BRIEFING_LAYOUT_METADATA], own: PRIVATE_PAGE_METADATA }),
  // A member's raid plan: the page is the same for everyone and loads the plan in the browser, but it is never indexed.
  headers: () => ({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }),
  pendingComponent: MapLoading,
  component: AccountBriefingPage,
});
