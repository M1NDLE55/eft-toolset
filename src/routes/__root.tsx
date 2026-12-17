import type { ReactNode } from "react";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import interFont from "@fontsource-variable/inter/wght.css?url";
import globalStyles from "@/app/globals.css?url";
import { GameModeProvider } from "@/components/game-mode/context";
import { ItemRundownProvider } from "@/app/components/item/rundown/rundown-link";
import { CloudflareAnalytics } from "@/app/components/global/cloudflare-analytics";
import { UsagePageViews } from "@/app/components/global/usage-page-views";
import { Header } from "@/app/components/global/header";
import { SettingsDialog } from "@/app/components/settings/settings-dialog";
import { SiteFooter } from "@/app/components/global/site-footer";
import { ServiceWorker } from "@/app/components/global/service-worker";
import { BuildUpdateNotice } from "@/app/components/global/build-update-notice";
import { SyncStatus } from "@/app/components/account/sync-status";
import { LivePricesPaused } from "@/app/components/global/live-prices-paused";
import { LibraryMigration } from "@/app/components/account/library-migration";
import { SettingsSync } from "@/app/components/account/settings-sync";
import { SignedInNotice } from "@/app/components/account/signed-in-notice";
import { appearanceScript } from "@/app/lib/settings/appearance";
import { AppearanceSync } from "@/app/components/global/appearance";
import { TextureBackground } from "@/app/components/global/texture-background";
import { pageHead } from "@/app/lib/seo/metadata";

export const Route = createRootRoute({
  head: ({ matches }) => {
    // A page's own route emits its metadata (pageHead); an unknown URL has only the site's. A 404 isn't indexed.
    const notFound = matches.some((match) => match.status === "notFound" || (match as { globalNotFound?: boolean }).globalNotFound);
    const site = matches.some((match) => match.staticData.pageHead) ? { meta: [], links: [] } : pageHead();
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" },
        { name: "theme-color", content: "#0e0e0e" },
        { name: "color-scheme", content: "dark" },
        ...(notFound ? [{ name: "robots", content: "noindex" }] : []),
        ...site.meta,
      ],
      links: [
        { rel: "preconnect", href: "https://assets.tarkov.dev" },
        { rel: "stylesheet", href: interFont },
        { rel: "stylesheet", href: globalStyles },
        ...site.links,
        // ?v= so browsers that kept the old blurry icon fetch the new one.
        { rel: "icon", href: "/favicon.ico?v=2", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
        { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      ],
    };
  },
  shellComponent: RootDocument,
  component: Outlet,
});

// Pages are cached and served to everyone, so nothing here reads the request: no per-request CSP
// nonce (see src/app/lib/security/headers.ts) and no cookies.
function RootDocument({ children }: { children: ReactNode }) {
  return (
    // The inline script sets the saved appearance on <html> before hydration.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceScript() }} />
        <HeadContent />
      </head>
      <body className="flex min-h-dvh flex-col">
        <a
          href="#content"
          className="unscaled sr-only z-50 bg-accent px-3 py-2 text-xs font-bold uppercase tracking-widest text-on-accent focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
        >
          Skip to content
        </a>
        <GameModeProvider>
          <Header />
          <div id="content" className="flex flex-1 flex-col">
            <TextureBackground />
            <ItemRundownProvider>{children}</ItemRundownProvider>
          </div>
          <SettingsDialog />
        </GameModeProvider>
        <SiteFooter />
        <ServiceWorker />
        <AppearanceSync />
        <SyncStatus />
        <div className="pointer-events-none fixed bottom-3 left-3 z-1100 flex max-w-[calc(100vw-1.5rem)] flex-col items-start gap-2">
          <BuildUpdateNotice />
          <LivePricesPaused />
        </div>
        <LibraryMigration />
        <SettingsSync />
        <SignedInNotice />
        <CloudflareAnalytics />
        <UsagePageViews />
        <Scripts />
      </body>
    </html>
  );
}
