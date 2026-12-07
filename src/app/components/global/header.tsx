"use client";

import Link from "@/app/lib/navigation/link";
import Image from "@/app/lib/navigation/image";
import { useSyncExternalStore } from "react";
import { Bot, ClipboardList, Crosshair, House, Layers, Map, Menu, Radar, Settings, Tag, type LucideIcon } from "lucide-react";
import { navLinks } from "@/app/lib/links";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GameModeMenu, GameModeToggle } from "@/components/game-mode/toggle";
import { SettingsLink } from "@/app/components/settings/settings-dialog";
import { useSettingsDialog } from "@/app/lib/settings/settings-dialog";
import { usePublicPathname } from "@/components/game-mode/use-public-pathname";
import { STALE_UPSTREAM_EVENT, isUpstreamStale } from "@/app/lib/api/transport";
import { isUpdatingPrices, subscribeUpdatingPrices } from "@/app/lib/prices/live-prices";

function subscribeStale(listener: () => void) {
  window.addEventListener(STALE_UPSTREAM_EVENT, listener);
  return () => window.removeEventListener(STALE_UPSTREAM_EVENT, listener);
}

/** Icons for the navigation; the Stash style's left rail shows them (src/app/appearance/stash.css). */
const NAV_ICONS: Record<string, LucideIcon> = {
  "/item": Tag,
  "/maps": Map,
  "/briefing": Radar,
  "/quests": ClipboardList,
  "/gun-builder": Crosshair,
  "/item-groups": Layers,
  "/mcp": Bot,
};

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Header() {
  const pathname = usePublicPathname() ?? "/";
  const staleUpstream = useSyncExternalStore(subscribeStale, isUpstreamStale, () => false);
  const updatingPrices = useSyncExternalStore(subscribeUpdatingPrices, isUpdatingPrices, () => false);
  const signedIn = useSignedInHint();
  const accountLabel = signedIn ? "Account" : "Sign in";
  const settings = useSettingsDialog();
  const settingsShown = isActive(pathname, "/settings") || settings.open;

  return (
    // The class names prefixed site- are what the Stash style reshapes into a left icon rail on wide
    // screens (src/app/appearance/stash.css). Classic, and Stash on narrow screens, is this top bar.
    <header className="site-header unscaled w-full border-b border-line bg-base">
      <div className="site-header-bar flex h-16 w-full items-center justify-between gap-3 px-4">
        <div className="site-header-main flex min-w-0 items-center gap-4">
          {/* The logo; the Stash style's rail shows a Home item in its place. */}
          <Link
            href="/"
            aria-label="EFT Toolset home"
            aria-current={pathname === "/" ? "page" : undefined}
            className={cn(
              "site-brand flex shrink-0 items-center text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
              pathname === "/" ? "text-accent-hi" : "text-ink-muted hover:text-ink"
            )}
          >
            <Image src="/black-logo.svg" alt="" height={37} width={100} priority className="site-brand-logo invert" />
            <House className="site-nav-icon hidden shrink-0" strokeWidth={1.5} aria-hidden />
            <span className="site-brand-label hidden" aria-hidden>
              Home
            </span>
          </Link>
          <nav aria-label="Tools" className="site-nav hidden items-center lg:flex">
            {navLinks.map((link) => {
              const active = isActive(pathname, link.href);
              const Icon = NAV_ICONS[link.href];
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "site-nav-link relative flex items-center whitespace-nowrap px-3 py-5 text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                    active ? "text-accent-hi" : "text-ink-muted hover:text-ink"
                  )}
                >
                  {Icon && <Icon className="site-nav-icon hidden shrink-0" strokeWidth={1.5} aria-hidden />}
                  <span className="site-nav-label">{link.text}</span>
                  {active && <span aria-hidden className="site-nav-active absolute inset-x-3 bottom-0 h-0.5 bg-accent" />}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="site-header-tools flex items-center gap-2">
          {/* The prices on the page are being replaced by newer ones the refresher pushed (live-prices.ts). */}
          <span role="status" aria-live="polite" className={cn("text-3xs uppercase tracking-widest text-accent", !updatingPrices && "sr-only")}>
            {updatingPrices ? "Updating prices" : ""}
          </span>
          {staleUpstream && (
            <span
              role="status"
              title="Tarkov.dev is unavailable; showing the most recent cached data."
              className="hidden text-3xs uppercase tracking-widest text-amber-300 sm:inline"
            >
              Cached data
            </span>
          )}
          <GameModeToggle />
          {/* Stash's rail shows the mode in use as one button in place of the switch. */}
          <GameModeMenu className="hidden" />
          <SettingsLink
            aria-label="Settings"
            title="Settings"
            aria-current={isActive(pathname, "/settings") ? "page" : undefined}
            data-open={settings.open || undefined}
            className={cn(
              "site-icon-link site-settings hidden h-10 w-10 items-center justify-center text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent lg:flex",
              settingsShown ? "text-accent-hi" : "text-ink-muted hover:text-ink"
            )}
          >
            <Settings className="site-settings-icon h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
            {/* Stash's rail labels it like the items above it. */}
            <span className="site-settings-label hidden" aria-hidden>
              Settings
            </span>
          </SettingsLink>
          <div className="site-menu lg:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="h-10 w-10" aria-label="Open menu">
                  <Menu className="h-5 w-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="unscaled min-w-48">
                {navLinks.map((link) => (
                  <DropdownMenuItem key={link.href} asChild className="py-3">
                    <Link
                      href={link.href}
                      aria-current={isActive(pathname, link.href) ? "page" : undefined}
                      className={cn(isActive(pathname, link.href) && "text-accent-hi")}
                    >
                      {link.text}
                    </Link>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem asChild className="py-3">
                  <SettingsLink section="account">{accountLabel}</SettingsLink>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="py-3">
                  <SettingsLink
                    aria-current={isActive(pathname, "/settings") ? "page" : undefined}
                    className={cn(isActive(pathname, "/settings") && "text-accent-hi")}
                  >
                    Settings
                  </SettingsLink>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </header>
  );
}
