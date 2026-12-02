"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { readStore, writeStores, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { STORE_KEYS } from "@/app/lib/storage/store-keys";
import { BUILD_STORE } from "@/app/lib/builds/store";
import { GROUP_STORE } from "@/app/lib/item-groups/store";
import { PLAN_STORE } from "@/app/lib/raid-planner/store";
import { activeLibrary, useAccountView } from "@/app/lib/account-sync/account-session";
import { chunkForImport, jsonBytes, migrationCandidates, preselect, selectionKey, type MigrationCandidate, type MigrationType } from "@/app/lib/account-sync/migration";
import type { LibrarySnapshot, SettingRecord } from "@/app/lib/sharing/types";
import { recordMoves, type MovedKind } from "@/app/lib/account-sync/moved-ids";
import { mergeSettingsIntoAccount, setSettingsDecision, settingsDecision, settingsToMove, type SettingsToMove } from "@/app/lib/account-sync/settings-sync";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * "Move your browser library to your account?" (§14.5). Offered once per account on this browser
 * when the signed-out library holds anything; Settings → Data in this browser opens it again.
 * What moved (or was already in the account) is removed from the browser; the rest stays. Each moved
 * build and plan's new id is recorded (moved-ids.ts), so its old page opens the account's copy.
 *
 * Quest progress and preferences are a row of their own: moving them merges this browser's copy
 * with the account's (settings-sync.ts), after which they sync. A browser with none of its own
 * starts syncing without asking; one whose person leaves them out keeps them apart until moved.
 */
export const MOVABLE_TYPES: readonly MigrationType[] = ["build", "item_group", "plan"];

const TYPE_LABEL: Record<MigrationType, string> = { build: "Builds", item_group: "Item groups", plan: "Raid plans" };
const DISMISSED_PREFIX = "eft-toolset:migration-offered:";

let requested = false;
const openListeners = new Set<() => void>();

let showing = false;
const showingListeners = new Set<() => void>();

function setShowing(value: boolean) {
  if (showing === value) return;
  showing = value;
  for (const listener of showingListeners) listener();
}

/**
 * Whether the dialog is open. A moved item's old page waits for it to close before going to the
 * account's copy: that page may be a full page load (plan pages are), which would take the dialog's
 * report away.
 */
export function useLibraryMigrationShowing() {
  return useSyncExternalStore(
    (listener) => {
      showingListeners.add(listener);
      return () => showingListeners.delete(listener);
    },
    () => showing,
    () => false
  );
}

/** Opens the dialog (from Settings). */
export function openLibraryMigration() {
  requested = true;
  for (const listener of openListeners) listener();
}

function useOpenRequests() {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    () => requested,
    () => false
  );
}

/** What the signed-out library holds. Groups count only once someone has saved them (not the defaults). */
export function readBrowserLibrary() {
  let groupsSaved = false;
  try {
    groupsSaved = window.localStorage.getItem(STORE_KEYS.itemGroups) !== null;
  } catch {
    groupsSaved = false;
  }
  return { builds: readStore(BUILD_STORE), groups: groupsSaved ? readStore(GROUP_STORE) : [], plans: readStore(PLAN_STORE) };
}

function offered(cacheKey: string) {
  try {
    return window.localStorage.getItem(`${DISMISSED_PREFIX}${cacheKey}`) !== null;
  } catch {
    return true;
  }
}

function markOffered(cacheKey: string) {
  try {
    window.localStorage.setItem(`${DISMISSED_PREFIX}${cacheKey}`, String(Date.now()));
  } catch {
    // storage unavailable
  }
}

type ImportResult = { index: number; status: string; id?: string; message?: string };

const MOVED_KIND: Partial<Record<MigrationType, MovedKind>> = { build: "build", plan: "plan" };

export function LibraryMigration() {
  const view = useAccountView();
  const requestedOpen = useOpenRequests();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [candidates, setCandidates] = useState<MigrationCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsToMove | null>(null);
  const [moveSettings, setMoveSettings] = useState(true);
  const library = view?.ready ? activeLibrary() : null;

  useEffect(() => {
    if (!library) return;
    const libraryOffered = offered(library.cacheKey);
    const settingsOpen = settingsDecision(library.cacheKey) !== "merged";
    if (!requestedOpen && libraryOffered && settingsDecision(library.cacheKey) !== null) return;
    const browser = readBrowserLibrary();
    let active = true;
    void library
      .request("/api/library")
      .then(async (response) => {
        if (!response.ok) throw new Error("Your account library couldn't be loaded.");
        const next = (await response.json()) as LibrarySnapshot;
        if (!active) return;
        const found =
          requestedOpen || !libraryOffered ? migrationCandidates(browser, next.hashes).filter((candidate) => MOVABLE_TYPES.includes(candidate.type)) : [];
        const toMove = settingsOpen ? settingsToMove(settingRecords(next)) : null;
        // Nothing of this browser's own to merge: the account's settings sync here from now on.
        if (settingsOpen && !toMove) setSettingsDecision(library.cacheKey, "merged");
        if (found.length === 0 && !toMove && !requestedOpen) {
          markOffered(library.cacheKey);
          return;
        }
        setSnapshot(next);
        setCandidates(found);
        setSettings(toMove);
        setMoveSettings(true);
        setSelected(preselect(found, roomOf(next)));
        setReport(null);
        setError(null);
        setOpen(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [library, requestedOpen]);

  const room = useMemo(() => (snapshot ? roomOf(snapshot) : null), [snapshot]);

  useEffect(() => {
    setShowing(open);
    return () => setShowing(false);
  }, [open]);

  function close() {
    if (library) {
      markOffered(library.cacheKey);
      if (settings && settingsDecision(library.cacheKey) === null) setSettingsDecision(library.cacheKey, "declined");
    }
    requested = false;
    for (const listener of openListeners) listener();
    setOpen(false);
  }

  async function move() {
    if (!library) return;
    setBusy(true);
    setError(null);
    const chosen = candidates.filter((candidate) => selected.has(selectionKey(candidate)));
    let moved = 0;
    let skipped = 0;
    const failures: string[] = [];
    let settingsMoved = false;
    try {
      for (const batch of chunkForImport(chosen, (candidate) => jsonBytes(candidate.value))) {
        const response = await library.request("/api/library/import", {
          method: "POST",
          body: JSON.stringify({ origin: "migration", items: batch.map((candidate) => ({ type: candidate.type, value: candidate.value })) }),
        });
        if (!response.ok) throw new Error(response.status === 429 ? "Too many imports today. Try again tomorrow." : "Moving stopped partway. Try again: nothing moves twice.");
        const { results } = (await response.json()) as { results: ImportResult[] };
        const done = new Set<string>();
        const moves: { kind: MovedKind; from: string; to: string }[] = [];
        for (const result of results) {
          const candidate = batch[result.index];
          if (!candidate) continue;
          if (result.status === "created" || result.status === "duplicate") {
            done.add(selectionKey(candidate));
            const kind = MOVED_KIND[candidate.type];
            if (kind && result.id) moves.push({ kind, from: candidate.key, to: result.id });
            if (result.status === "created") moved += 1;
            else skipped += 1;
          } else {
            failures.push(`${candidate.name}: ${result.message ?? result.status}`);
          }
        }
        // The map first: once the browser's copy is gone, its old page looks the new id up.
        recordMoves(moves);
        removeFromBrowser(batch.filter((candidate) => done.has(selectionKey(candidate))));
      }
      if (settings && moveSettings && snapshot) {
        mergeSettingsIntoAccount(library, settingRecords(snapshot));
        settingsMoved = true;
      }
      setReport(
        [
          chosen.length > 0 || !settingsMoved ? `Moved ${moved} item${moved === 1 ? "" : "s"} to your account.` : "",
          skipped ? `${skipped} were already there.` : "",
          settingsMoved ? "Your quest progress and preferences now sync with your account." : "",
          failures.length ? `Left in this browser: ${failures.join("; ")}` : "",
        ]
          .filter(Boolean)
          .join(" ")
      );
      await library.catchUp();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Moving stopped partway. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!open || !room) return null;
  const blocked = candidates.filter((candidate) => candidate.blocked);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Move your browser library to your account?</DialogTitle>
          <DialogDescription>
            Your account keeps them on every device you sign in on. Anything you leave stays in this browser, under Settings → Data in this browser.
          </DialogDescription>
        </DialogHeader>
        {report ? (
          <p role="status" className="text-sm text-[#ccc]">
            {report}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {MOVABLE_TYPES.map((type) => {
              const items = candidates.filter((candidate) => candidate.type === type && !candidate.blocked).sort((a, b) => b.updatedAt - a.updatedAt);
              if (items.length === 0) return null;
              const chosen = items.filter((candidate) => selected.has(selectionKey(candidate))).length;
              return (
                <fieldset key={type} className="flex flex-col gap-2 border border-[#1a1a1a] p-3">
                  <legend className="px-1 text-3xs font-bold uppercase tracking-widest text-[#c8b384]">{TYPE_LABEL[type]}</legend>
                  <p className="text-xs text-[#999]">
                    {chosen} of {items.length} selected · room for {Math.max(0, room[type])} more in your account
                    {items.length > Math.max(0, room[type]) && ". The rest stay in this browser."}
                  </p>
                  <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                    {items.map((candidate) => {
                      const key = selectionKey(candidate);
                      const checked = selected.has(key);
                      const full = !checked && chosen >= room[type];
                      return (
                        <label key={key} className="flex items-center gap-2 text-sm text-[#ccc]">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={full || busy}
                            onChange={() =>
                              setSelected((current) => {
                                const next = new Set(current);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              })
                            }
                          />
                          <span className="truncate">{candidate.name || "Untitled"}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
            {blocked.length > 0 && (
              <p className="text-xs text-[#999]">
                {blocked.length} plan{blocked.length === 1 ? " is" : "s are"} bigger than an account plan can hold and will stay in this browser:{" "}
                {blocked.map((candidate) => candidate.name).join(", ")}.
              </p>
            )}
            {settings && (
              <fieldset className="flex flex-col gap-2 border border-[#1a1a1a] p-3">
                <legend className="px-1 text-3xs font-bold uppercase tracking-widest text-[#c8b384]">Quest progress and preferences</legend>
                <label className="flex items-start gap-2 text-sm text-[#ccc]">
                  <input type="checkbox" className="mt-1" checked={moveSettings} disabled={busy} onChange={() => setMoveSettings((current) => !current)} />
                  <span>
                    {settingsSummary(settings)}
                    <span className="block text-xs text-[#999]">
                      Merged with your account&apos;s: every quest ticked in either is kept, and the newest change to each preference wins. Then they sync.
                    </span>
                  </span>
                </label>
              </fieldset>
            )}
            {candidates.length === 0 && !settings && <p className="text-sm text-[#888]">Everything in this browser is already in your account.</p>}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          {report ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={busy}>
                Not now
              </Button>
              <Button onClick={() => void move()} disabled={busy || (selected.size === 0 && !(settings && moveSettings))}>
                {busy ? "Moving…" : "Move to your account"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function settingRecords(snapshot: LibrarySnapshot): SettingRecord[] {
  return snapshot.records.filter((record): record is SettingRecord => record.kind === "setting");
}

function settingsSummary({ quests, questsTicked, preferences }: SettingsToMove) {
  const parts = [
    quests ? (questsTicked > 0 ? `${questsTicked} quest${questsTicked === 1 ? "" : "s"} ticked` : "Your quest progress") : "",
    preferences > 0 ? `${preferences} preference${preferences === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return parts.join(" and ");
}

function roomOf(snapshot: LibrarySnapshot): Record<MigrationType, number> {
  return {
    build: snapshot.limits.builds - snapshot.usage.builds,
    item_group: snapshot.limits.itemGroups - snapshot.usage.itemGroups,
    plan: snapshot.limits.ownedPlans - snapshot.usage.ownedPlans,
  };
}

/** Removes moved and duplicate items from the signed-out library, in one write. */
function removeFromBrowser(done: MigrationCandidate[]) {
  if (done.length === 0) return;
  const builds = new Set(done.filter((item) => item.type === "build").map((item) => item.key));
  const groups = new Set(done.filter((item) => item.type === "item_group").map((item) => item.key));
  const plans = new Set(done.filter((item) => item.type === "plan").map((item) => item.key));
  const entries: { definition: StoreDefinition<unknown>; value: unknown }[] = [];
  if (builds.size) entries.push({ definition: BUILD_STORE as StoreDefinition<unknown>, value: readStore(BUILD_STORE).filter((build) => !builds.has(build.id)) });
  if (groups.size) entries.push({ definition: GROUP_STORE as StoreDefinition<unknown>, value: readStore(GROUP_STORE).filter((group) => !groups.has(group.name)) });
  if (plans.size) entries.push({ definition: PLAN_STORE as StoreDefinition<unknown>, value: readStore(PLAN_STORE).filter((plan) => !plans.has(plan.id)) });
  writeStores(entries);
}
