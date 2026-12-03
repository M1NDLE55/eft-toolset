"use client";

import Link from "@/app/lib/navigation/link";
import Image from "@/app/lib/navigation/image";
import { useSyncExternalStore } from "react";
import { Bot, ClipboardList, Crosshair, House, Layers, Map, Menu, Settings, Tag, UserRound, type LucideIcon } from "lucide-react";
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
import { GameModeToggle } from "@/components/game-mode/toggle";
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
  "/raid-planner": Map,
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
          <Link
            href="/settings#account"
            aria-label={accountLabel}
            title={accountLabel}
            className="site-icon-link relative hidden h-10 w-10 items-center justify-center text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent lg:flex"
          >
            <UserRound className={cn("h-4 w-4", signedIn && "text-accent-hi")} aria-hidden />
            {signedIn && <span aria-hidden className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-accent-hi" />}
          </Link>
          <Link
            href="/settings"
            aria-label="Settings"
            title="Settings"
            aria-current={isActive(pathname, "/settings") ? "page" : undefined}
            className={cn(
              "site-icon-link hidden h-10 w-10 items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-accent lg:flex",
              isActive(pathname, "/settings") ? "text-accent-hi" : "text-ink-muted hover:text-ink"
            )}
          >
            <Settings className="h-4 w-4" aria-hidden />
          </Link>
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
                  <Link href="/settings#account">{accountLabel}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="py-3">
                  <Link
                    href="/settings"
                    aria-current={isActive(pathname, "/settings") ? "page" : undefined}
                    className={cn(isActive(pathname, "/settings") && "text-accent-hi")}
                  >
                    Settings
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </header>
  );
}
