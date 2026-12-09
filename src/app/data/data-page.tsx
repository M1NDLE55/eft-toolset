"use client";

import { useEffect, useState, useSyncExternalStore, type ChangeEvent, type DragEvent } from "react";
import {
  ChevronRight,
  ClipboardList,
  Cloud,
  Crosshair,
  Download,
  Layers,
  Map as MapIcon,
  Settings,
  Tag,
  Upload,
  type LucideIcon,
} from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { trackUsage } from "@/app/lib/usage/track";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SettingsLink } from "@/app/components/settings/settings-dialog";
import { useHydrated, useStore } from "@/app/lib/storage/use-store";
import {
  BACKUP_STORES,
  MAX_BACKUP_BYTES,
  applyRestore,
  countOf,
  createAccountBackup,
  createBackup,
  parseBackup,
  restoreToAccount,
  type RestorePlan,
} from "@/app/lib/storage/backup";
import { activeLibrary, useAccountView } from "@/app/lib/account-sync/account-session";
import { useSettingsSynced } from "@/app/lib/account-sync/settings-sync";
import { useAccountsConfigured } from "@/app/lib/account/configured";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { QUEST_PROGRESS_STORE } from "@/app/lib/quests/progress-store";
import { SCOUTED_STORE } from "@/app/lib/scouted-items/store";
import { BACKUP_IMPORT_PARAM, STORE_KEYS } from "@/app/lib/storage/store-keys";
import { decodeSharePayload } from "@/app/lib/share-codec";
import { cn } from "@/lib/utils";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";

const LIBRARY_META: Record<string, { icon: LucideIcon; href: string; description: string; accountSynced: boolean }> = {
  [STORE_KEYS.gunBuilds]: { icon: Crosshair, href: "/gun-builder", description: "Custom weapon builds", accountSynced: true },
  [STORE_KEYS.raidPlans]: { icon: MapIcon, href: "/maps", description: "Sketches and raid briefings", accountSynced: true },
  [STORE_KEYS.itemGroups]: { icon: Layers, href: "/item-groups", description: "Loot watchlists", accountSynced: true },
  [QUEST_PROGRESS_STORE.key]: { icon: ClipboardList, href: "/quests", description: "Completed quests & level", accountSynced: true },
  [SCOUTED_STORE.key]: { icon: Tag, href: "/item", description: "Recent price checks", accountSynced: false },
};

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** The backup in a /data#import=… link, as made by the MCP endpoint's create_import_link. */
function useImportPayload() {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => ""
  );
  return new URLSearchParams(hash.replace(/^#/, "")).get(BACKUP_IMPORT_PARAM);
}

function clearImportHash() {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

function useStoreDisplayCount(index: number) {
  const { definition } = BACKUP_STORES[index];
  const value = useStore(definition);
  const account = useAccountView();
  // Signed in, builds, groups and plans are the account's (§12.1).
  const accountCount = account
    ? definition.key === STORE_KEYS.gunBuilds
      ? account.builds.length
      : definition.key === STORE_KEYS.itemGroups
        ? account.itemGroups.length
        : definition.key === STORE_KEYS.raidPlans
          ? account.cachedPlans.length
          : null
    : null;
  if (accountCount !== null) return accountCount;
  if (definition.key === QUEST_PROGRESS_STORE.key && value && typeof value === "object") {
    const modes = value as Record<string, { completed?: unknown[] }>;
    const total = Object.values(modes).reduce(
      (sum, entry) => sum + (Array.isArray(entry?.completed) ? entry.completed.length : 0),
      0
    );
    return total;
  }
  return countOf(value);
}

function LibraryCard({ index }: { index: number }) {
  const { label, definition } = BACKUP_STORES[index];
  const count = useStoreDisplayCount(index);
  const account = useAccountView();
  const settingsSynced = useSettingsSynced();
  const meta = LIBRARY_META[definition.key];
  const Icon = meta.icon;
  const inAccount = Boolean(
    account && (definition.key === QUEST_PROGRESS_STORE.key ? settingsSynced : meta.accountSynced)
  );

  return (
    <li>
      <Link
        href={meta.href}
        className="group flex items-center gap-3 border border-line bg-panel p-3.5 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="flex size-10 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
          <Icon className="h-4.5 w-4.5" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold leading-snug text-ink-strong group-hover:text-ink-title">{label}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
            <span>{meta.description}</span>
            {inAccount && (
              <span className="inline-flex shrink-0 items-center gap-1 border border-emerald-900/60 bg-emerald-950/30 px-1.5 py-0.5 text-4xs font-bold uppercase tracking-wider text-emerald-300">
                <Cloud className="h-2.5 w-2.5" aria-hidden />
                Account
              </span>
            )}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-base font-semibold tabular-nums text-ink-title">
            {count === null ? "Saved" : count}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
      </Link>
    </li>
  );
}

function SettingRow({ index }: { index: number }) {
  const { label, definition } = BACKUP_STORES[index];
  const value = useStore(definition);
  const isDefault = JSON.stringify(value) === JSON.stringify(definition.defaultValue());
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
      <span className="text-ink-soft">{label}</span>
      <span className={cn("text-3xs font-bold uppercase tracking-wider", isDefault ? "text-ink-dim" : "text-accent-hi")}>
        {isDefault ? "Default" : "Custom"}
      </span>
    </li>
  );
}

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function DataPage() {
  const hydrated = useHydrated();
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const importPayload = useImportPayload();

  useEffect(() => {
    if (!importPayload) return;
    let cancelled = false;
    decodeSharePayload(importPayload)
      .then((value) => parseBackup(JSON.stringify(value)))
      .then(
        (parsed) => {
          if (cancelled) return;
          setPlan(parsed);
          setMessage({ tone: "ok", text: "Review the data from this link, then merge it into yours." });
        },
        (reason: unknown) => {
          if (cancelled) return;
          setMessage({
            tone: "error",
            text: reason instanceof Error ? `This import link can't be used: ${reason.message}` : "This import link is damaged.",
          });
        }
      );
    return () => {
      cancelled = true;
    };
  }, [importPayload]);

  const account = useAccountView();
  const settingsSynced = useSettingsSynced();
  const accountsConfigured = useAccountsConfigured();

  const libraryIndices = BACKUP_STORES.flatMap((store, index) => (store.definition.key in LIBRARY_META ? [index] : []));
  const settingIndices = BACKUP_STORES.flatMap((store, index) => (store.definition.key in LIBRARY_META ? [] : [index]));

  const exportAll = async () => {
    const library = activeLibrary();
    if (library) {
      const { skippedPlans, ...backup } = await createAccountBackup(library);
      download(JSON.stringify(backup, null, 2), `eft-toolset-backup-${backup.exportedAt.slice(0, 10)}.json`);
      setMessage({
        tone: "ok",
        text:
          skippedPlans > 0
            ? `Backup downloaded. ${skippedPlans} shared plan${skippedPlans === 1 ? " isn't" : "s aren't"} included: their owners don't allow copies, or they aren't on this device yet.`
            : "Backup downloaded.",
      });
      return;
    }
    const backup = createBackup();
    download(JSON.stringify(backup, null, 2), `eft-toolset-backup-${backup.exportedAt.slice(0, 10)}.json`);
    setMessage({ tone: "ok", text: "Backup downloaded." });
    trackUsage("data.export");
  };

  const readBackupFile = async (file: File | undefined) => {
    setPlan(null);
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error("This backup is larger than 10 MB.");
      setPlan(parseBackup(await file.text()));
      setMessage(null);
    } catch (reason) {
      setMessage({ tone: "error", text: reason instanceof Error ? reason.message : "Could not read this backup." });
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    await readBackupFile(file);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    void readBackupFile(event.dataTransfer.files[0]);
  };

  const restore = async (mode: "merge" | "replace") => {
    if (!plan) return;
    const library = activeLibrary();
    if (library) {
      try {
        const report = await restoreToAccount(plan, library, mode);
        setPlan(null);
        if (importPayload) clearImportHash();
        setMessage({
          tone: report.failed.length ? "error" : "ok",
          text: [
            `Added ${report.created} item${report.created === 1 ? "" : "s"} to your account.`,
            report.duplicates ? `${report.duplicates} were already there.` : "",
            report.failed.length
              ? `Didn't fit: ${report.failed.slice(0, 5).join("; ")}${report.failed.length > 5 ? `, and ${report.failed.length - 5} more` : ""}.`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
        });
      } catch (reason) {
        setMessage({ tone: "error", text: reason instanceof Error ? reason.message : "Could not restore this backup." });
      }
      return;
    }
    try {
      applyRestore(plan, mode);
      setPlan(null);
      if (importPayload) clearImportHash();
      setMessage({ tone: "ok", text: mode === "merge" ? "Backup merged into your data." : "Your data was replaced with the backup." });
      trackUsage("data.import", { outcome: "ok" });
    } catch (reason) {
      setMessage({ tone: "error", text: reason instanceof Error ? reason.message : "Could not restore this backup." });
      trackUsage("data.import", { outcome: "error" });
    }
  };

  return (
    <main className={PAGE_MAIN}>
      <div className={PAGE_COLUMN}>
        <PageHeader
          title="Your data"
          actions={
            <Button asChild variant="outline">
              <SettingsLink section="account">
                <Settings aria-hidden />
                {account ? "Account settings" : "Settings"}
              </SettingsLink>
            </Button>
          }
          intro={
            account ? (
              settingsSynced ? (
                "Your builds, item groups, plans, quest progress and preferences are in your account; the rest of your settings are in this browser. Back them up to a file anytime."
              ) : (
                "Your builds, item groups and plans are in your account; settings are in this browser. Back them up to a file anytime."
              )
            ) : (
              <>
                Everything you create is saved locally in this browser. Export a JSON backup to move it to another
                device
                {accountsConfigured ? (
                  <>
                    , or{" "}
                    <a href={signInHref("data", "/data")} className="text-accent-hi underline underline-offset-2 hover:text-ink-title">
                      sign in to sync it with your account
                    </a>
                    .
                  </>
                ) : (
                  "."
                )}
              </>
            )
          }
        />

        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={cn(
              "border px-3.5 py-2.5 text-sm",
              message.tone === "error"
                ? "border-red-900/60 bg-red-950/30 text-red-200"
                : "border-emerald-900/60 bg-emerald-950/30 text-emerald-200"
            )}
          >
            {message.text}
          </p>
        )}

        {/* Restore preview panel */}
        {plan && (
          <section aria-labelledby="restore" className="flex flex-col gap-3 border border-accent-line bg-accent-deep p-4">
            <h2 id="restore" className={SECTION_HEADING}>
              Restore backup{plan.exportedAt ? ` from ${new Date(plan.exportedAt).toLocaleString()}` : ""}
            </h2>
            <ul className="divide-y divide-raised-2 border border-line bg-panel text-sm text-ink">
              {plan.entries.map((entry) => (
                <li key={entry.key} className="flex justify-between gap-3 px-3 py-2">
                  <span>{entry.label}</span>
                  <span className="tabular-nums text-ink-muted">{entry.count === null ? "Setting" : entry.count}</span>
                </li>
              ))}
            </ul>
            {plan.rejected.length > 0 && (
              <p className="text-xs text-amber-200">Skipped because they failed validation: {plan.rejected.join(", ")}.</p>
            )}
            <p className="text-xs text-ink-mid">
              {account
                ? "Groups, builds and plans are added to your account (exact copies of what you have are skipped, and its limits apply). Merge keeps your settings; Replace overwrites the settings listed above."
                : "Merge adds groups, builds, plans, and recent items you don't already have and keeps your settings. Replace overwrites everything listed above."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void restore("merge")}>Merge</Button>
              <ConfirmDialog
                trigger={
                  <Button variant="outline" className="text-red-300 hover:text-red-200">
                    Replace
                  </Button>
                }
                title="Replace your data?"
                description="The listed data in this browser will be overwritten by the backup. This cannot be undone."
                confirmLabel="Replace"
                onConfirm={() => void restore("replace")}
              />
              <Button
                variant="ghost"
                onClick={() => {
                  setPlan(null);
                  if (importPayload) clearImportHash();
                }}
              >
                Cancel
              </Button>
            </div>
          </section>
        )}

        {/* Export & Restore action cards */}
        <section aria-label="Backup and restore" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col justify-between gap-4 border border-line bg-panel p-4">
            <div className="flex flex-col gap-1.5">
              <h2 className={SECTION_HEADING}>Export backup</h2>
              <p className="text-sm text-ink-mid">
                Download a single <code className="text-xs text-ink-strong">.json</code> file containing all of your
                saved builds, raid plans, item groups, quest progress and appearance settings.
              </p>
            </div>
            <div>
              <Button onClick={() => void exportAll()} disabled={!hydrated}>
                <Download aria-hidden /> Download backup
              </Button>
            </div>
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "flex flex-col justify-between gap-4 border p-4 transition-colors",
              dragging ? "border-accent bg-accent-wash" : "border-dashed border-line-2 bg-panel"
            )}
          >
            <div className="flex flex-col gap-1.5">
              <h2 className={SECTION_HEADING}>Restore from file</h2>
              <p className="text-sm text-ink-mid">
                Drop a backup <code className="text-xs text-ink-strong">.json</code> file here or choose one from your
                device. You&apos;ll preview its contents before merging or replacing.
              </p>
            </div>
            <div>
              <Button variant="outline" asChild>
                <label className="cursor-pointer">
                  <Upload aria-hidden /> Restore from file
                  <input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void onFile(event)} />
                </label>
              </Button>
            </div>
          </div>
        </section>

        {/* Saved library cards */}
        <section aria-labelledby="saved" className="flex flex-col gap-3">
          <h2 id="saved" className={SECTION_HEADING}>
            {account ? "Your library" : "Saved in this browser"}
          </h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {hydrated
              ? libraryIndices.map((index) => <LibraryCard key={BACKUP_STORES[index].definition.key} index={index} />)
              : libraryIndices.map((index) => (
                  <li key={BACKUP_STORES[index].definition.key} className="h-17 animate-shimmer border border-line" />
                ))}
          </ul>
        </section>

        {/* Preferences & view settings */}
        <section aria-labelledby="saved-settings" className="flex flex-col gap-2.5">
          <h2 id="saved-settings" className={SECTION_HEADING}>
            Preferences &amp; view settings · {settingIndices.length}
          </h2>
          <ul className="grid grid-cols-1 divide-y divide-raised-2 border border-line bg-panel sm:grid-cols-2 sm:divide-y-0">
            {hydrated
              ? settingIndices.map((index) => <SettingRow key={BACKUP_STORES[index].definition.key} index={index} />)
              : settingIndices.map((index) => (
                  <li key={BACKUP_STORES[index].definition.key} className="h-8 animate-shimmer" />
                ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
