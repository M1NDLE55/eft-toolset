"use client";

import Link from "@/app/lib/navigation/link";
import Image from "@/app/lib/navigation/image";
import { useState, useSyncExternalStore } from "react";
import { SideDrawerContent } from "@/components/ui/side-drawer";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ClipboardList, Crosshair, House, Layers, Map, Menu, Plug, Radar, Settings, Tag, Target, User, type LucideIcon } from "lucide-react";
import { KnightAvatar } from "@/app/components/knight/knight-header";
import { navLinks } from "@/app/lib/links";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GameModeDrawer, GameModeMenu, GameModeToggle } from "@/components/game-mode/toggle";
import { SettingsLink } from "@/app/components/settings/settings-dialog";
import { useSettingsDialog } from "@/app/lib/settings/settings-dialog";
import { usePublicPathname } from "@/components/game-mode/use-public-pathname";
import { STALE_UPSTREAM_EVENT, isUpstreamStale } from "@/app/lib/api/transport";
import { isUpdatingPrices, subscribeUpdatingPrices } from "@/app/lib/prices/live-prices";

function subscribeStale(listener: () => void) {
  window.addEventListener(STALE_UPSTREAM_EVENT, listener);
  return () => window.removeEventListener(STALE_UPSTREAM_EVENT, listener);
}

/** Icons for the navigation; the Stash style's left rail shows them (src/app/appearance/stash.css). Knight shows his face instead. */
const NAV_ICONS: Record<string, LucideIcon> = {
  "/item": Tag,
  "/maps": Map,
  "/briefing": Radar,
  "/quests": ClipboardList,
  "/gun-builder": Crosshair,
  "/ammo": Target,
  "/item-groups": Layers,
  "/mcp": Plug,
};

const KNIGHT_HREF = "/knight";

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
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    // The class names prefixed site- are what the Stash style reshapes into a left icon rail on wide
    // screens (src/app/appearance/stash.css). Classic, and Stash on narrow screens, is this top bar.
    <header className="site-header unscaled w-full border-b border-line bg-base">
      {/* Below 400px the logo, padding and gaps tighten so the mode switch, Knight and the menu fit a 375px phone. */}
      <div className="site-header-bar flex h-16 w-full items-center justify-between gap-3 px-4 max-[400px]:gap-2 max-[400px]:px-3">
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
            <Image src="/black-logo.svg" alt="" height={37} width={100} priority className="site-brand-logo invert max-[400px]:h-auto max-[400px]:w-20" />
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
                    // Tighter below xl so all the links fit beside the tools in the top bar from 1024px.
                    "site-nav-link relative flex items-center whitespace-nowrap px-1.5 py-5 text-2xs font-bold uppercase tracking-wider transition-colors focus-visible:outline-2 focus-visible:outline-accent xl:px-3 xl:text-xs xl:tracking-widest",
                    active ? "text-accent-hi" : "text-ink-muted hover:text-ink"
                  )}
                >
                  {link.href === KNIGHT_HREF ? (
                    // Beside the label in the classic top bar; above it, rail-sized, in Stash's rail (stash.css).
                    <KnightAvatar className="site-nav-avatar mr-1.5 size-4.5" />
                  ) : (
                    Icon && <Icon className="site-nav-icon hidden shrink-0" strokeWidth={1.5} aria-hidden />
                  )}
                  <span className="site-nav-label">{link.text}</span>
                  {active && <span aria-hidden className="site-nav-active absolute inset-x-1.5 bottom-0 h-0.5 bg-accent xl:inset-x-3" />}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="site-header-tools flex items-center gap-1.5 sm:gap-2">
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
          {/* Classic desktop top bar shows the 3-way switch; phones/tablets get a compact button that slides out a side drawer. */}
          <div className="hidden lg:contents">
            <GameModeToggle />
          </div>
          <GameModeDrawer className="lg:hidden" />
          {/* Stash's rail shows the mode in use as one button in place of the switch. */}
          <GameModeMenu className="hidden" />
          <SettingsLink
            aria-label="Settings"
            title="Settings"
            data-open={settings.open || undefined}
            className={cn(
              "site-icon-link site-settings hidden h-10 w-10 items-center justify-center text-xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent lg:flex",
              settings.open ? "text-accent-hi" : "text-ink-muted hover:text-ink"
            )}
          >
            <Settings className="site-settings-icon h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
            {/* Stash's rail labels it like the items above it. */}
            <span className="site-settings-label hidden" aria-hidden>
              Settings
            </span>
          </SettingsLink>
          <div className="site-menu lg:hidden">
            <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <DialogPrimitive.Trigger asChild>
                <Button variant="outline" size="icon" className="h-10 w-10" aria-label={menuOpen ? "Close menu" : "Open menu"}>
                  <Menu className="h-5 w-5" />
                </Button>
              </DialogPrimitive.Trigger>
              <SideDrawerContent title="Menu" description="Site navigation, account and settings." closeLabel="Close menu" className="w-[min(82vw,19rem)]" hideOnDesktop>
                <nav aria-label="Mobile navigation" className="flex flex-1 flex-col overflow-y-auto py-1">
                  {navLinks.map((link) => {
                    const active = isActive(pathname, link.href);
                    const Icon = NAV_ICONS[link.href];
                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setMenuOpen(false)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
                          active
                            ? "bg-raised font-semibold text-accent-hi shadow-[inset_2px_0_0_var(--color-accent-hi)]"
                            : "text-ink-soft hover:bg-raised hover:text-ink-title"
                        )}
                      >
                        {link.href === KNIGHT_HREF ? (
                          <KnightAvatar className="size-5" />
                        ) : (
                          Icon && <Icon className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.75} aria-hidden />
                        )}
                        <span>{link.text}</span>
                      </Link>
                    );
                  })}
                </nav>
                <div className="flex flex-col border-t border-line py-1">
                  <SettingsLink
                    section="account"
                    onClick={() => setMenuOpen(false)}
                    className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm text-ink-soft transition-colors hover:bg-raised hover:text-ink-title focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                  >
                    <User className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.75} aria-hidden />
                    <span>{accountLabel}</span>
                  </SettingsLink>
                  <SettingsLink
                    onClick={() => setMenuOpen(false)}
                    className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm text-ink-soft transition-colors hover:bg-raised hover:text-ink-title focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                  >
                    <Settings className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.75} aria-hidden />
                    <span>Settings</span>
                  </SettingsLink>
                </div>
              </SideDrawerContent>
            </DialogPrimitive.Root>
          </div>
        </div>
      </div>
    </header>
  );
}
