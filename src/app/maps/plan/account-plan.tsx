"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertTriangle, CloudOff, Download, LoaderCircle, Undo2 } from "lucide-react";
import { useParams, useRouter } from "@/app/lib/navigation/hooks";
import Link from "@/app/lib/navigation/link";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { downloadPlanFile } from "@/app/lib/maps/plan-file";
import { activeLibrary, useAccountMode, useAccountView, useLibraryHydrated } from "@/app/lib/account-sync/account-session";
import { PlanSession, type SessionView } from "@/app/lib/account-sync/plan-session";
import type { AccountLibrary } from "@/app/lib/account-sync/account-library";
import type { PlanIssue } from "@/app/lib/account-sync/plan-cache";
import { LocalMissing } from "@/components/local-missing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MapStageSkeleton } from "@/app/components/maps/map-chrome";
import type { EditorSession } from "@/app/components/maps/plan-editor";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { documentKind, documentPath, type DocumentKind } from "@/app/lib/maps/plan-kind";
import { overlayPanel } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";
import { createLiveSession } from "./live-session";
import { highlightsOf, presenceColor } from "./presence";
import type { LiveCursors } from "@/app/components/maps/cursor-layer";

/** What an account document's page draws once it has loaded: the session, its view, and the editor wiring. */
export interface AccountPlanContext {
  planId: string;
  session: PlanSession;
  view: SessionView & { plan: RaidPlan };
  config: MapConfig;
  /** The editor session, without its share control (each page brings its own). */
  editor: Omit<EditorSession, "share">;
}

interface AccountPlanProps {
  /** Which kind this page shows; the other kind is sent to its own page. */
  kind: DocumentKind;
  /** Live over a WebSocket (briefings) or HTTP only (sketches). */
  live: boolean;
  /** Where "back" goes, and its label. */
  home: { href: string; label: string };
  children: (context: AccountPlanContext) => ReactNode;
}

/**
 * An account's sketch or briefing, for its members (§7.3). It opens from the account cache at
 * once, so it works offline; owners and editors can edit offline too, and their changes replay when
 * the connection is back (§12.8). A document of the other kind is sent to its own page, so old
 * links to the other kind still open.
 */
export function AccountPlan(props: AccountPlanProps) {
  const { planId } = useParams<{ planId: string }>();
  const mode = useAccountMode();
  const hydrated = useLibraryHydrated();
  const account = useAccountView();
  const library = account?.ready ? activeLibrary() : null;
  const noun = props.kind === "raid" ? "briefing" : "sketch";

  if (!hydrated) return <MapStageSkeleton>Loading {noun}</MapStageSkeleton>;
  if (mode !== "account") {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <h1 className="text-xl font-black uppercase tracking-widest text-ink-title">Sign in to open this {noun}</h1>
          <p className="text-sm text-ink-muted">This {noun} belongs to an account. Sign in to see it if it&apos;s shared with you.</p>
          <Button asChild>
            <a href={`/auth/sign-in?return=${encodeURIComponent(documentPath(props.kind, planId, true))}`}>Sign in</a>
          </Button>
        </div>
      </div>
    );
  }
  if (!library) return <MapStageSkeleton>Loading {noun}</MapStageSkeleton>;
  return <PlanSessionView key={planId} library={library} planId={planId} {...props} />;
}

function useSession(library: AccountLibrary, planId: string, live: boolean) {
  const session = useMemo(() => (live ? createLiveSession(library, planId) : new PlanSession(library, planId)), [library, planId, live]);
  useEffect(() => {
    const release = library.planOpened(planId);
    void session.open();
    return () => {
      release();
      session.close();
    };
  }, [library, planId, session]);
  const view = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.view(),
    () => session.view()
  );
  return { session, view };
}

function PlanSessionView({ library, planId, kind, live, home, children }: AccountPlanProps & { library: AccountLibrary; planId: string }) {
  const router = useRouter();
  const { session, view } = useSession(library, planId, live);
  const highlights = useMemo(() => highlightsOf(view.presence, view.myKey), [view.presence, view.myKey]);
  const cursors = useMemo<LiveCursors>(
    () => ({
      // Names come from presence, so a presence change redraws them too.
      subscribe: (listener) => {
        const stopCursors = session.subscribeCursors(listener);
        const stopView = session.subscribe(listener);
        return () => {
          stopCursors();
          stopView();
        };
      },
      list: () => {
        const presence = session.view().presence;
        return [...session.cursorPositions()].map(([key, at]) => ({
          key,
          at,
          name: presence.find((entry) => entry.key === key && entry.via === "web")?.name ?? "Someone",
          color: presenceColor(key),
        }));
      },
      move: (at) => session.moveCursor(at),
    }),
    [session]
  );
  const actualKind = view.plan ? documentKind(view.plan) : null;

  useEffect(() => {
    if (actualKind && actualKind !== kind) router.replace(documentPath(actualKind, planId, true));
  }, [actualKind, kind, planId, router]);

  if (view.offlineCopy) return <OfflineCopyView session={session} view={view} home={home} />;
  if (!view.ready || (actualKind && actualKind !== kind)) return <MapStageSkeleton>Loading</MapStageSkeleton>;
  if (!view.plan) {
    return <LocalMissing title={view.error ?? "Not found"} backHref={home.href} backLabel={home.label} />;
  }
  const config = getMapConfig(view.plan.mapKey);
  if (!config) return <LocalMissing title="This map is no longer available" backHref={home.href} backLabel={home.label} />;

  const editor: Omit<EditorSession, "share"> = {
    plan: view.plan,
    readOnly: view.readOnly,
    apply: (next, options) => session.edit(next, options),
    undo: () => session.undo(),
    redo: () => session.redo(),
    canUndo: view.canUndo,
    canRedo: view.canRedo,
    banner: <PlanBanner session={session} view={view} />,
    onSelect: (target) => session.select(target),
    onDrag: (target, position) => {
      const id = target.slice(target.indexOf(":") + 1);
      session.preview([target.startsWith("wp:") ? { t: "wp.move", id, at: position } : { t: "note.move", id, at: position }]);
    },
    highlights,
    cursors: live ? cursors : undefined,
  };
  return (
    <>
      {children({ planId, session, view: view as SessionView & { plan: RaidPlan }, config, editor })}
      {view.conflict && <NoteConflictDialog session={session} view={view} />}
    </>
  );
}

function PlanBanner({ session, view }: { session: PlanSession; view: SessionView }) {
  const items: ReactNode[] = [];
  if (!view.online || view.pendingCreate) {
    items.push(
      <div key="offline" className={cn(overlayPanel, "flex items-center gap-2 px-3 py-2 text-xs text-ink")}>
        <CloudOff className="h-3.5 w-3.5 text-accent-hi" aria-hidden />
        <span>
          Offline{view.syncedAt ? ` · last synced ${new Date(view.syncedAt).toLocaleTimeString()}` : ""}
          {view.queued > 0 ? ` · ${view.queued} change${view.queued === 1 ? "" : "s"} waiting` : ""}
        </span>
      </div>
    );
  }
  if (view.error) {
    items.push(
      <p key="error" role="alert" className={cn(overlayPanel, "px-3 py-2 text-xs text-red-200")}>
        {view.error}
      </p>
    );
  }
  if (view.issues.length > 0) items.push(<IssuesPanel key="issues" session={session} issues={view.issues} />);
  for (const notice of view.notices) {
    items.push(
      <p key={notice.id} role="status" className={cn(overlayPanel, "px-3 py-2 text-xs text-accent-gold")}>
        {notice.text}
      </p>
    );
  }
  // Who's here is in the page's header (PresenceStack), not over the map.
  if (items.length === 0) return null;
  return <div className="flex flex-col gap-2">{items}</div>;
}

/** "Couldn't apply" (§12.8): offline changes the plan refused, kept until the user chooses. */
function IssuesPanel({ session, issues }: { session: PlanSession; issues: PlanIssue[] }) {
  return (
    <div className={cn(overlayPanel, "flex flex-col gap-2 border-accent-muted p-3 text-xs")}>
      <p className="flex items-center gap-2 font-bold uppercase tracking-widest text-accent-gold">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Couldn&apos;t apply
      </p>
      {issues.map((issue) => (
        <div key={issue.opId} className="flex flex-wrap items-center gap-2 border-t border-line-2 pt-2 text-ink">
          <span className="min-w-0 flex-1">{issue.message}</span>
          {issue.kind === "gone" && issue.restore.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => void session.addBack(issue.opId)}>
              <Undo2 /> Add it back
            </Button>
          )}
          {issue.kind === "limit" && (
            <Button size="sm" variant="outline" onClick={() => void session.retryIssue(issue.opId)}>
              Try again
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void session.dropIssue(issue.opId)}>
            Discard
          </Button>
        </div>
      ))}
    </div>
  );
}

function NoteConflictDialog({ session, view }: { session: PlanSession; view: SessionView }) {
  const conflict = view.conflict!;
  const [busy, setBusy] = useState(false);
  const choose = async (choice: "mine" | "theirs" | "both") => {
    setBusy(true);
    await session.resolveConflict(choice);
    setBusy(false);
  };
  return (
    <Dialog open>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{conflict.byName} changed this note while you were editing</DialogTitle>
          <DialogDescription>
            {conflict.title ? `“${conflict.title}”: ` : ""}choose which {conflict.field === "title" ? "title" : "text"} to keep.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="border border-line-2 p-2 text-sm">
            <p className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Yours</p>
            <p className="mt-1 whitespace-pre-wrap text-ink-strong">{conflict.mine || "(empty)"}</p>
          </div>
          <div className="border border-line-2 p-2 text-sm">
            <p className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{conflict.byName}&apos;s</p>
            <p className="mt-1 whitespace-pre-wrap text-ink-strong">{conflict.theirs || "(empty)"}</p>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void choose("theirs")}>
            Keep theirs
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void choose("both")}>
            Keep both
          </Button>
          <Button disabled={busy} onClick={() => void choose("mine")}>
            Keep mine
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Access ended while this device had offline changes (§12.8): the copy of what the user last saw is
 * kept here, never synced, until they save it as their own plan, download it, or discard it.
 */
function OfflineCopyView({ session, view, home }: { session: PlanSession; view: SessionView; home: { href: string; label: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copy = view.offlineCopy!;
  const content = session.offlineCopyContent();
  const counts = { route: Object.keys(copy.doc.waypoints).length, drawings: Object.keys(copy.doc.drawings).length, notes: Object.keys(copy.doc.notes).length };
  return (
    <main className="flex flex-1 justify-center p-4">
      <div className="flex w-full max-w-lg flex-col gap-4 py-10">
        <h1 className="text-xl font-black uppercase tracking-widest text-ink-title">Offline copy</h1>
        <p className="text-sm text-ink-body">
          {copy.reason} Your offline changes are kept here: “{copy.name}”, {counts.route} route points, {counts.drawings} drawings, {counts.notes} notes.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const result = await session.saveOfflineCopy();
              setBusy(false);
              if (result.ok) router.push(documentPath(content ? documentKind(content) : "sketch", result.planId, true));
              else setError(result.message);
            }}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null} Save as my own
          </Button>
          <Button variant="outline" disabled={!content} onClick={() => content && downloadPlanFile([{ id: session.planId, createdAt: copy.createdAt, updatedAt: copy.createdAt, ...content }])}>
            <Download /> Download as file
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              await session.discardOfflineCopy();
              router.push(home.href);
            }}
          >
            Discard
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
        <Link href={home.href} className="text-xs text-ink-muted hover:text-ink">
          {home.label}
        </Link>
      </div>
    </main>
  );
}
