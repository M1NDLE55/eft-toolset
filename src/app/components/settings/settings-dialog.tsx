"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import Link, { type LinkProps } from "@/app/lib/navigation/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronRight, X } from "lucide-react";
import { usePublicPathname } from "@/components/game-mode/use-public-pathname";
import { SettingsNav, SettingsSectionBody, sectionTitle } from "@/app/components/settings/settings-sections";
import {
  closeSettings,
  DEFAULT_SETTINGS_SECTION,
  OPEN_SETTINGS_PARAM,
  openSettings,
  settingsSection,
  showSettingsSection,
  useSettingsDialog,
  type SettingsSectionId,
} from "@/app/lib/settings/settings-dialog";
import { settingsPath } from "@/app/lib/settings/settings-path";

/**
 * Settings as a window over the page, opened from the header (and anywhere else a SettingsLink is),
 * so changing a setting never leaves the page it's for. It has no page of its own: a page loaded with
 * ?settings=<section> opens it there, which is what links from outside and the sign-in routes use.
 */
export function SettingsDialog() {
  const { open, section } = useSettingsDialog();
  const pathname = usePublicPathname();
  const shownAt = useRef(pathname);

  // Following a link inside (to /data) leaves the window behind.
  useEffect(() => {
    if (shownAt.current !== pathname) closeSettings();
    shownAt.current = pathname;
  }, [pathname]);

  // ?settings=<section> (a settings link, or where a sign-in from the window returns to): open the
  // window there, once. After this effect, so arriving at a page with it isn't taken for leaving.
  // An old /settings#<section> address forwards here with its section in the fragment.
  useEffect(() => {
    const url = new URL(window.location.href);
    const asked = url.searchParams.get(OPEN_SETTINGS_PARAM);
    if (asked === null) return;
    const fromHash = settingsSection(url.hash.slice(1));
    url.searchParams.delete(OPEN_SETTINGS_PARAM);
    if (fromHash) url.hash = "";
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    openSettings(fromHash ?? settingsSection(asked) ?? DEFAULT_SETTINGS_SECTION);
  }, [pathname]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && closeSettings()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Focus the window itself, not its first button, so nothing looks selected until the keyboard moves.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          className="settings-dialog fixed inset-0 z-50 m-auto flex h-dvh w-full flex-col overflow-hidden bg-base shadow-[0_40px_120px_-20px_rgb(0_0_0/0.8)] duration-200 focus:outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] sm:h-[min(54rem,calc(100dvh-3rem))] sm:w-[min(76rem,calc(100vw-3rem))] sm:border sm:border-line-2"
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line pl-4 pr-2 sm:pl-5">
            <DialogPrimitive.Title className="flex min-w-0 items-center gap-2 text-sm">
              <span className="text-ink-muted">Settings</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden />
              <span className="truncate text-ink-strong">{sectionTitle(section)}</span>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close settings"
              className="flex h-9 w-9 items-center justify-center text-ink-muted transition-colors hover:bg-panel hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="h-4 w-4" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <SettingsNav
              active={section}
              onSelect={showSettingsSection}
              className="shrink-0 border-b border-line bg-well px-2 py-2 sm:w-56 sm:overflow-y-auto sm:border-r sm:border-b-0 sm:px-2.5 sm:py-3"
            />
            {/* A new scroll position per section: each one starts at its top. */}
            <div key={section} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
                <SettingsSectionBody id={section} />
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const modified = (event: MouseEvent) => event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * A link to a section of Settings. A plain click opens the Settings window over the page; opening it
 * in a new tab goes to the home page with the window open there.
 */
export function SettingsLink({
  section = DEFAULT_SETTINGS_SECTION,
  onClick,
  ...props
}: { section?: SettingsSectionId } & Omit<LinkProps, "href">) {
  return (
    <Link
      prefetch={false}
      {...props}
      href={settingsPath(section)}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || modified(event)) return;
        event.preventDefault();
        openSettings(section);
      }}
    />
  );
}
