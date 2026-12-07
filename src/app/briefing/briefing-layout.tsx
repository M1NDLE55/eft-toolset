import type { ReactNode } from "react";
import type { Metadata } from "@/app/lib/seo/metadata";
import { BRIEFING_TITLE, BRIEFING_DESCRIPTION } from "@/app/lib/seo/site-copy";
import { preconnectMapAssets } from "@/app/maps/maps-layout";

export const BRIEFING_LAYOUT_METADATA: Metadata = {
  title: "Raid Briefing",
  description: BRIEFING_DESCRIPTION,
  alternates: { canonical: "/briefing" },
  openGraph: {
    title: `${BRIEFING_TITLE} | EFT Toolset`,
    description: BRIEFING_DESCRIPTION,
    url: "/briefing",
    images: [{ url: "/briefing-og-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${BRIEFING_TITLE} | EFT Toolset`,
    description: BRIEFING_DESCRIPTION,
    images: ["/briefing-og-image.png"],
  },
};

export function BriefingLayout({ children }: { children: ReactNode }) {
  preconnectMapAssets();
  return <main className="min-w-0">{children}</main>;
}
