import type { ReactNode } from "react";
import type { Metadata } from "@/app/lib/seo/metadata";
import { MAPS_TITLE, MAPS_DESCRIPTION } from "@/app/lib/seo/site-copy";
import { preconnect } from "react-dom";

export const MAP_ASSET_ORIGIN = "https://assets.tarkov.dev";

export const MAPS_LAYOUT_METADATA: Metadata = {
  title: "Interactive maps",
  description: MAPS_DESCRIPTION,
  alternates: { canonical: "/maps" },
  openGraph: {
    title: `${MAPS_TITLE} | EFT Toolset`,
    description: MAPS_DESCRIPTION,
    url: "/maps",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${MAPS_TITLE} | EFT Toolset`,
    description: MAPS_DESCRIPTION,
    images: ["/home-og-image.png"],
  },
};

/** Map tiles and SVGs load from tarkov.dev's asset host; connecting early saves a round trip. */
export function preconnectMapAssets() {
  preconnect(MAP_ASSET_ORIGIN);
  preconnect(MAP_ASSET_ORIGIN, { crossOrigin: "anonymous" });
}

export function MapsLayout({ children }: { children: ReactNode }) {
  preconnectMapAssets();
  return <main className="min-w-0">{children}</main>;
}
