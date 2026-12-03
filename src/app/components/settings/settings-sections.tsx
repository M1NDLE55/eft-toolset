"use client";

import Link from "@/app/lib/navigation/link";
import { useState, type ReactNode } from "react";
import { ArrowRight, Bot, Check, DatabaseBackup, House, Palette, UserRound, type LucideIcon } from "lucide-react";
import { LayoutPreview } from "@/app/components/home/layout-previews";
import { CopySnippet } from "@/app/components/mcp/copy-snippet";
import { AccountSection } from "@/app/components/settings/account-section";
import { AppearanceSetting } from "@/app/components/settings/appearance-setting";
import { useHydrated } from "@/app/lib/storage/use-store";
import { DEFAULT_HOME_LAYOUT, HOME_LAYOUTS, setHomeLayout, useHomeLayout, type HomeLayout } from "@/app/lib/settings/store";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "@/app/lib/settings/settings-dialog";
import { cn } from "@/lib/utils";

const ICONS: Record<SettingsSectionId, LucideIcon> = {
  account: UserRound,
  appearance: Palette,
  "home-screen": House,
  "ai-assistants": Bot,
  data: DatabaseBackup,
};

const DESCRIPTIONS: Record<SettingsSectionId, string> = {
  account:
    "Optional. Everything on this website works without an account. With one, your library is on every device you sign in on, and AI assistants can use EFT Toolset.",
  appearance: "How the whole site looks. Mix any style with any colours and comfort level; your content stays the same.",
  "home-screen": "Pick what the home page shows. Each one keeps the item search and links to every tool.",
  "ai-assistants": "Connect Claude, ChatGPT, Cursor and other assistants to every tool. They sign in with your EFT Toolset account.",
  data: "Back up your groups, builds, plans and these settings to a file, or restore them. Signed in, groups, builds and plans are in your account, and quest progress and most preferences sync with it too.",
};

export const sectionTitle = (id: SettingsSectionId) => SETTINGS_SECTIONS.find((section) => section.id === id)!.title;

const linkClass =
  "text-xs font-bold uppercase tracking-widest text-accent-hi underline underline-offset-4 hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent";

/** The list of sections beside Settings: a column on wide screens, a row of tabs on narrow ones. */
export function SettingsNav({
  active,
  onSelect,
  hrefs = false,
  className,
}: {
  active: SettingsSectionId;
  onSelect?: (section: SettingsSectionId) => void;
  /** Link each section to its /settings#id address (on the page), rather than only switching to it. */
  hrefs?: boolean;
  className?: string;
}) {
  return (
    <nav aria-label="Settings sections" className={className}>
      <ul className="flex gap-1 overflow-x-auto sm:flex-col sm:gap-0.5 sm:overflow-visible">
        {SETTINGS_SECTIONS.map((section) => {
          const Icon = ICONS[section.id];
          const current = active === section.id;
          const content = (
            <>
              <Icon className={cn("h-4 w-4 shrink-0", current ? "text-accent-hi" : "text-ink-low")} strokeWidth={1.75} aria-hidden />
              {section.title}
            </>
          );
          const itemClass = cn(
            "flex w-full items-center gap-2.5 whitespace-nowrap px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
            current ? "bg-raised text-ink-strong" : "text-ink-muted hover:bg-panel hover:text-ink"
          );
          return (
            <li key={section.id} className="shrink-0">
              {hrefs ? (
                <Link href={`/settings#${section.id}`} replace scroll={false} prefetch={false} aria-current={current ? "page" : undefined} className={itemClass}>
                  {content}
                </Link>
              ) : (
                <button type="button" aria-current={current ? "page" : undefined} onClick={() => onSelect?.(section.id)} className={itemClass}>
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** One section of Settings: its title, what it's for, and its controls. */
export function SettingsSectionBody({ id }: { id: SettingsSectionId }) {
  return (
    <section id={`settings-${id}`} aria-labelledby={`settings-${id}-title`} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h2 id={`settings-${id}-title`} className="text-lg font-black uppercase tracking-widest text-ink-title">
          {sectionTitle(id)}
        </h2>
        <p className="max-w-3xl text-sm leading-relaxed text-ink-muted">{DESCRIPTIONS[id]}</p>
      </div>
      <SectionControls id={id} />
    </section>
  );
}

function SectionControls({ id }: { id: SettingsSectionId }): ReactNode {
  switch (id) {
    case "account":
      return <AccountSection />;
    case "appearance":
      return <AppearanceSetting />;
    case "home-screen":
      return <HomeScreenSetting />;
    case "ai-assistants":
      return (
        <>
          <CopySnippet template="{endpoint}" label="server URL" />
          <Link href="/mcp" className={cn(linkClass, "inline-flex items-center gap-1.5 self-start")}>
            Setup for each assistant <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </>
      );
    case "data":
      return (
        <Link href="/data" className={cn(linkClass, "self-start")}>
          Back up or restore
        </Link>
      );
  }
}

function HomeScreenSetting() {
  const hydrated = useHydrated();
  const stored = useHomeLayout();
  const [fallback, setFallback] = useState<HomeLayout | null>(null);
  const [error, setError] = useState("");
  const selected = fallback ?? stored;

  const choose = (layout: HomeLayout) => {
    try {
      setHomeLayout(layout);
      setFallback(null);
      setError("");
    } catch (reason) {
      setFallback(layout);
      setError(reason instanceof Error ? reason.message : "Could not save this setting.");
    }
  };

  return (
    <>
      <div role="radiogroup" aria-labelledby="settings-home-screen-title" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {HOME_LAYOUTS.map((layout) => {
          const active = hydrated && selected === layout.id;
          return (
            <button
              key={layout.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => choose(layout.id)}
              className={cn(
                "group flex flex-col gap-3 border bg-panel p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                active ? "border-accent" : "border-line hover:border-line-3"
              )}
            >
              <LayoutPreview layout={layout.id} />
              <span className="flex items-start gap-3">
                <span
                  className={cn(
                    "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border",
                    active ? "border-accent bg-accent text-on-accent" : "border-line-3"
                  )}
                >
                  {active && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-widest text-ink-strong">
                    {layout.name}
                    {layout.id === DEFAULT_HOME_LAYOUT && <span className="border border-line-2 px-1.5 py-0.5 text-4xs text-ink-muted">Default</span>}
                  </span>
                  <span className="text-sm text-ink-muted">{layout.description}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </>
  );
}
