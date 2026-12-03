import { ReactNode } from "react";
import type { Metadata } from "@/app/lib/seo/metadata";
import { GUN_BUILDER_TITLE, GUN_BUILDER_DESCRIPTION } from "@/app/lib/seo/site-copy";
import { PAGE_MAIN } from "@/app/components/global/page-header";

export const GUN_BUILDER_LAYOUT_METADATA: Metadata = {
  title: "Gun builder",
  description: GUN_BUILDER_DESCRIPTION,
  alternates: { canonical: "/gun-builder" },
  openGraph: {
    title: `${GUN_BUILDER_TITLE} | EFT Toolset`,
    description: GUN_BUILDER_DESCRIPTION,
    url: "/gun-builder",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${GUN_BUILDER_TITLE} | EFT Toolset`,
    description: GUN_BUILDER_DESCRIPTION,
    images: ["/home-og-image.png"],
  },
};

export function GunBuilderLayout({ children }: { children: ReactNode }) {
  return (
    <main className={PAGE_MAIN}>
      {children}
    </main>
  );
}
