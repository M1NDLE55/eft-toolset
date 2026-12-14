"use client";

import { useEffect, useState } from "react";
import { LogIn, LogOut, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { announceAccountChange } from "@/app/lib/account/signed-in";
import { pageWithSettings } from "@/app/lib/settings/settings-dialog";
import { activeLibrary, signOutOfAccountCache, useAccountView } from "@/app/lib/account-sync/account-session";
import { openLibraryMigration, readBrowserLibrary } from "@/app/components/account/library-migration";
import { Input } from "@/components/ui/input";
import { useStore } from "@/app/lib/storage/use-store";
import { BUILD_STORE } from "@/app/lib/builds/store";
import { GROUP_STORE } from "@/app/lib/item-groups/store";
import { PLAN_STORE } from "@/app/lib/maps/store";
import { cn } from "@/lib/utils";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { QUEST_PROGRESS_STORE } from "@/app/lib/quests/progress-store";
import { progressIsEmpty } from "@/app/lib/account-sync/settings-merge";
import { useSettingsSynced } from "@/app/lib/account-sync/settings-sync";

interface AccountUser {
  email: string;
  name: string | null;
  createdAt: string;
}

type AccountState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "signed_out" }
  | { kind: "signed_in"; user: AccountUser }
  | { kind: "error"; message: string };

type Notice = { tone: "ok" | "error"; text: string } | null;

const RETURN_NOTICES: Record<string, Notice> = {
  "signed-in": { tone: "ok", text: "You're signed in." },
  error: { tone: "error", text: "Sign-in didn't finish. Try again." },
  busy: { tone: "error", text: "Too many requests. Wait a moment and try again." },
};

/**
 * The notice taken from the address bar and not shown yet. Kept outside the component: the section
 * can mount more than once while the page settles (the Settings window opening as the page
 * hydrates), and a mount that goes before it has loaded the account would otherwise lose it.
 */
let untold: Notice = null;

/** Reads ?account=… left by the sign-in routes once, then drops it from the address bar. */
function takeReturnNotice(): Notice {
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get("account");
  if (!outcome) return untold;
  url.searchParams.delete("account");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  untold = RETURN_NOTICES[outcome] ?? null;
  return untold;
}

async function loadAccount(): Promise<AccountState> {
  try {
    const response = await fetch("/api/account", { cache: "no-store" });
    const body = (await response.json()) as { configured?: boolean; user?: AccountUser | null; error?: string };
    if (!response.ok) return { kind: "error", message: body.error ?? "Your account can't be checked right now." };
    if (!body.configured) return { kind: "off" };
    return body.user ? { kind: "signed_in", user: body.user } : { kind: "signed_out" };
  } catch {
    return { kind: "error", message: "Your account can't be checked right now." };
  } finally {
    announceAccountChange();
  }
}

export function AccountSection() {
  const [state, setState] = useState<AccountState>({ kind: "loading" });
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    const returned = takeReturnNotice();
    void loadAccount().then((next) => {
      if (!active) return;
      setState(next);
      if (returned) {
        setNotice(returned);
        untold = null;
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const [unsynced, setUnsynced] = useState<number | null>(null);

  /** Warns first when this browser holds changes that haven't reached the server (§12.7). */
  const requestSignOut = async () => {
    const count = (await activeLibrary()?.unsyncedCount()) ?? 0;
    if (count > 0) setUnsynced(count);
    else await signOut();
  };

  const signOut = async () => {
    setPending(true);
    setUnsynced(null);
    try {
      await signOutOfAccountCache();
      const response = await fetch("/api/account/sign-out", { method: "POST" });
      const body = (await response.json()) as { url?: string; error?: string };
      announceAccountChange();
      if (!response.ok || !body.url) throw new Error(body.error ?? "You couldn't be signed out. Try again.");
      window.location.assign(body.url);
    } catch (reason) {
      setPending(false);
      setNotice({ tone: "error", text: reason instanceof Error ? reason.message : "You couldn't be signed out. Try again." });
    }
  };

  const deleteAccount = async () => {
    setPending(true);
    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      const body = (await response.json()) as { error?: string };
      announceAccountChange();
      if (!response.ok) throw new Error(body.error ?? "Your account couldn't be deleted. Try again.");
      await signOutOfAccountCache();
      setState({ kind: "signed_out" });
      setNotice({ tone: "ok", text: "Your account was deleted." });
    } catch (reason) {
      setNotice({ tone: "error", text: reason instanceof Error ? reason.message : "Your account couldn't be deleted. Try again." });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {state.kind === "loading" && <div className="h-24 border border-line bg-panel animate-shimmer" aria-busy />}

      {state.kind === "off" && (
        <p className="border border-line bg-panel px-4 py-3 text-sm text-ink-muted">Accounts aren&apos;t set up on this server.</p>
      )}

      {state.kind === "error" && (
        <p role="alert" className="border border-red-900/60 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {state.message}
        </p>
      )}

      {state.kind === "signed_out" && (
        <div className="flex flex-col gap-4 border border-line bg-panel p-4">
          <p className="text-sm text-ink-body">
            You&apos;re not signed in, so your builds, plans, item groups and quest progress are saved only in this browser. Sign in to keep
            them on every device, share links that stay up to date, plan raids live with your squad, and connect an AI assistant.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              {/* Back to this page, with the Settings window open again. */}
              <a href={signInHref("settings", pageWithSettings("account"))}>
                <LogIn /> Sign in or create account
              </a>
            </Button>
          </div>
        </div>
      )}

      {state.kind === "signed_in" && (
        <div className="flex flex-col gap-4 border border-line bg-panel p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-accent-line text-accent-hi">
              <UserRound className="h-5 w-5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-sm font-bold text-ink-strong">{state.user.name ?? state.user.email}</span>
              {state.user.name && <span className="truncate text-sm text-ink-mid">{state.user.email}</span>}
              <span className="text-xs text-ink-low">
                Member since {new Date(state.user.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void requestSignOut()} disabled={pending}>
              <LogOut /> Sign out
            </Button>
          </div>
          {unsynced !== null && (
            <div role="alert" className="flex flex-col gap-2 border border-accent-muted bg-accent-wash p-3 text-sm text-accent-gold">
              <span>
                {unsynced} change{unsynced === 1 ? " hasn't" : "s haven't"} synced yet. Signing out will discard {unsynced === 1 ? "it" : "them"}.
              </span>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setUnsynced(null)}>
                  Stay signed in
                </Button>
                <Button size="sm" variant="outline" onClick={() => void signOut()}>
                  Sign out anyway
                </Button>
              </div>
            </div>
          )}
          <DisplayNameField />
          <BrowserData />
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <p className="text-xs text-ink-muted">
              Deleting your account signs you out everywhere, ends your AI assistants&apos; access, and deletes your account&apos;s builds, item
              groups and links. Plans you own pass to their next member, or are deleted if no one else is in them. Data in this browser is
              kept.
            </p>
            <ConfirmDialog
              trigger={
                <Button variant="outline" className="self-start text-red-300 hover:text-red-200" disabled={pending}>
                  Delete account
                </Button>
              }
              title="Delete your account?"
              description="Your EFT Toolset account, its builds, item groups and links are deleted, and your AI assistants lose access. Plans you own pass to their next member or are deleted. Data in this browser is kept. Deleted data may stay recoverable for up to 30 days. This cannot be undone."
              confirmLabel="Delete account"
              onConfirm={() => void deleteAccount()}
            />
          </div>
        </div>
      )}

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "border px-3 py-2 text-sm",
            notice.tone === "error" ? "border-red-900/60 bg-red-950/30 text-red-200" : "border-emerald-900/60 bg-emerald-950/30 text-emerald-200"
          )}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}

/** The name co-members see on shared plans (§16.3). Generated at first, never the real name. */
function DisplayNameField() {
  const view = useAccountView();
  const [value, setValue] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (!view?.ready) return null;
  const current = value ?? view.displayName;
  const save = async () => {
    const library = activeLibrary();
    if (!library) return;
    const response = await library.request("/api/profile", { method: "PATCH", body: JSON.stringify({ displayName: current }) });
    const body = (await response.json()) as { displayName?: string; error?: { message: string } };
    setMessage(response.ok ? "Saved." : (body.error?.message ?? "Couldn't save."));
    if (response.ok) {
      setValue(null);
      await library.resync().catch(() => undefined);
    }
  };
  return (
    <form
      className="flex flex-col gap-2 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="display-name" className="text-xs text-ink-muted">
        Display name, shown to people on plans you share. Your email is never shown.
      </label>
      <div className="flex gap-2">
        <Input id="display-name" value={current} maxLength={32} onChange={(event) => setValue(event.target.value)} className="max-w-xs text-base sm:text-sm" />
        <Button type="submit" variant="outline" disabled={current.trim().length < 2 || current === view.displayName}>
          Save
        </Button>
      </div>
      {message && <p className="text-xs text-ink-mid">{message}</p>}
    </form>
  );
}

/** Settings → Data in this browser: what the signed-out library still holds while signed in (§14.5). */
function BrowserData() {
  const view = useAccountView();
  // Re-read when the signed-out stores change (a move removes what it moved).
  useStore(BUILD_STORE);
  useStore(GROUP_STORE);
  useStore(PLAN_STORE);
  const quests = useStore(QUEST_PROGRESS_STORE);
  const synced = useSettingsSynced();
  if (!view?.ready) return null;
  const library = readBrowserLibrary();
  const counts = { builds: library.builds.length, groups: library.groups.length, plans: library.plans.length };
  const questsApart = !synced && !progressIsEmpty(quests);
  if (counts.builds + counts.groups + counts.plans === 0 && !questsApart) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      {counts.builds + counts.groups + counts.plans > 0 && (
        <p className="text-xs text-ink-muted">
          Data in this browser: {counts.builds} builds, {counts.groups} item groups and {counts.plans} raid plans that aren&apos;t in your account.
        </p>
      )}
      {questsApart && <p className="text-xs text-ink-muted">Your quest progress and preferences in this browser don&apos;t sync with your account yet.</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={openLibraryMigration}>
          Move to account
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href="/data">Download backup</a>
        </Button>
      </div>
    </div>
  );
}
