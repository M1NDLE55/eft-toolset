"use client";

import { useRouterState } from "@tanstack/react-router";
import { SettingsNav, SettingsSectionBody } from "@/app/components/settings/settings-sections";
import { DEFAULT_SETTINGS_SECTION, settingsSection } from "@/app/lib/settings/settings-dialog";
import { useHydrated } from "@/app/lib/storage/use-store";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader } from "@/app/components/global/page-header";

/**
 * Settings as a page: the same sections as the Settings window (settings-dialog.tsx), one at a time,
 * with the one shown in the address (/settings#account), where links from outside and the sign-in
 * routes land.
 */
export function SettingsPage() {
  // The address decides the section (the server never sees it, so the first render is the default).
  const hash = useRouterState({ select: (state) => state.location.hash });
  const hydrated = useHydrated();
  const section = (hydrated && settingsSection(hash.replace(/^#/, ""))) || DEFAULT_SETTINGS_SECTION;

  return (
    <main className={PAGE_MAIN}>
      <div className={PAGE_COLUMN}>
        <PageHeader title="Settings" intro="Your account, AI assistants, and how the site works for you." />
        <div className="flex flex-col gap-6 sm:flex-row sm:gap-10">
          <SettingsNav active={section} hrefs className="shrink-0 sm:sticky sm:top-6 sm:w-52 sm:self-start" />
          <div className="min-w-0 flex-1">
            <SettingsSectionBody id={section} />
          </div>
        </div>
      </div>
    </main>
  );
}
