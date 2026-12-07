"use client";

import { useEffect, useState } from "react";
import { Copy, Crown, Download, EllipsisVertical, Link2Off, LogOut, Trash2, Users } from "lucide-react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { downloadPlanFile } from "@/app/lib/maps/plan-file";
import type { PlanSession, SessionView } from "@/app/lib/account-sync/plan-session";
import type { PublicMember } from "@/app/lib/durable/plan-store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LinksPanel, type LinkInfo } from "@/app/components/sharing/links-panel";
import { Toggle } from "@/app/components/sharing/link-controls";
import { iconButton } from "@/app/components/maps/ui";
import { ReportButton } from "@/app/sharing/report-button";

const ROLE_LABEL = { owner: "Owner", editor: "Editor", viewer: "Viewer" } as const;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, cache: "no-store", headers: init.body ? { "Content-Type": "application/json" } : undefined });
  const body = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? "Something went wrong. Try again.");
  return body;
}

/**
 * Host (§4, §8.1): members and their roles, invites and links, "Allow copies", copy and export,
 * transfer, leave and delete. Owner administration acts on other people, so it needs a connection.
 *
 * A briefing is `collaborative`: people are invited to it and edit it live. A sketch isn't (it's
 * shared as a snapshot link instead), so its menu keeps only copy, download, leave and delete, plus
 * the member list when a sketch from before the split already has other members.
 */
export function PlanMembersButton({
  session,
  view,
  onLeft,
  collaborative = true,
  noun = "plan",
  defaultOpen = false,
}: {
  session: PlanSession;
  view: SessionView;
  onLeft: () => void;
  collaborative?: boolean;
  noun?: string;
  /** Opens at once, as after "Share live". */
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [members, setMembers] = useState<PublicMember[]>(view.members);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openLinks, setOpenLinks] = useState(0);
  // Remounts the links panel so it shows the links after "Stop sharing" revoked them.
  const [linksKey, setLinksKey] = useState(0);
  const owner = view.role === "owner";
  const planId = session.planId;
  const plan = view.plan!;
  const canCopy = owner || view.allowCopy;

  useEffect(() => {
    if (!open || !view.online) return;
    let active = true;
    call<{ members: PublicMember[] }>(`/api/plans/${planId}/members`)
      .then((body) => active && setMembers(body.members))
      .catch((reason: unknown) => active && setError(reason instanceof Error ? reason.message : "Members couldn't be loaded."));
    return () => {
      active = false;
    };
  }, [open, planId, view.online, view.members]);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      const body = await call<{ members: PublicMember[] }>(`/api/plans/${planId}/members`).catch(() => null);
      if (body) setMembers(body.members);
      await session.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  const others = members.filter((member) => !member.you && member.role !== "owner");
  const shared = others.length > 0 || openLinks > 0;

  /** Revokes every link and removes everyone else. The plan itself stays, with only its owner. */
  function stopSharing() {
    return act(async () => {
      const { links } = await call<{ links: LinkInfo[] }>(`/api/links?type=plan&id=${encodeURIComponent(planId)}`);
      const live = links.filter((link) => link.status === "active" || link.status === "paused");
      const results = await Promise.allSettled([
        ...live.map((link) => call(`/api/links/${link.code}`, { method: "DELETE" })),
        ...others.map((member) => call(`/api/plans/${planId}/members/${member.key}`, { method: "DELETE" })),
      ]);
      setLinksKey((key) => key + 1);
      if (results.some((result) => result.status === "rejected")) throw new Error("Some links or members couldn't be removed. Try again.");
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={iconButton} title={collaborative ? "Members and invites" : `${noun[0].toUpperCase()}${noun.slice(1)} options`}>
          {collaborative ? <Users className="h-4 w-4" aria-hidden /> : <EllipsisVertical className="h-4 w-4" aria-hidden />}
          <span className="sr-only">{collaborative ? "Members and invites" : `${noun} options`}</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{plan.name}</DialogTitle>
          <DialogDescription>
            {owner ? `You own this ${noun}.` : `You're ${view.role === "editor" ? "an editor" : "a viewer"}.`}
            {view.online ? "" : " Sharing and members need a connection."}
          </DialogDescription>
        </DialogHeader>

        {(collaborative || members.length > 1) && (
        <section className="flex flex-col gap-2">
          <h3 className="text-3xs font-bold uppercase tracking-widest text-accent-hi">People · {members.length}</h3>
          <ul className="flex flex-col gap-1">
            {members.map((member) => (
              <li key={member.key} className="flex flex-wrap items-center gap-2 border border-line px-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate text-ink-strong">
                  {member.displayName}
                  {member.you ? " (you)" : ""}
                </span>
                {owner && !member.you && member.role !== "owner" ? (
                  <>
                    <select
                      aria-label={`Role for ${member.displayName}`}
                      value={member.role}
                      disabled={busy || !view.online}
                      onChange={(event) => void act(() => call(`/api/plans/${planId}/members/${member.key}`, { method: "PATCH", body: JSON.stringify({ role: event.target.value }) }))}
                      className="h-8 border border-line-2 bg-panel px-1 text-xs text-ink-strong"
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline" disabled={busy || !view.online} title="Make owner">
                          <Crown />
                        </Button>
                      }
                      title={`Hand ${plan.name} to ${member.displayName}?`}
                      description="They become the owner, and you stay on as an editor."
                      confirmLabel="Hand over"
                      onConfirm={() => void act(() => call(`/api/plans/${planId}/transfer`, { method: "POST", body: JSON.stringify({ to: member.key }) }))}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !view.online}
                      title="Remove"
                      onClick={() => void act(() => call(`/api/plans/${planId}/members/${member.key}`, { method: "DELETE" }))}
                    >
                      <Trash2 />
                    </Button>
                  </>
                ) : (
                  <span className="text-3xs uppercase tracking-widest text-ink-muted">{ROLE_LABEL[member.role]}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
        )}

        {collaborative && (owner || view.role === "editor") && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-3xs font-bold uppercase tracking-widest text-accent-hi">{owner ? "Invite and share" : "Invite viewers"}</h3>
              {owner && shared && (
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy || !view.online}>
                      <Link2Off /> Stop sharing
                    </Button>
                  }
                  title={`Stop sharing ${plan.name}?`}
                  description={`Every link stops working and everyone else is removed. The ${noun} stays in your account with everything on it, and you can share it again any time.`}
                  confirmLabel="Stop sharing"
                  onConfirm={() => void stopSharing()}
                />
              )}
            </div>
            <LinksPanel
              key={linksKey}
              onLinks={(links) => setOpenLinks(links.filter((link) => link.status === "active" || link.status === "paused").length)}
              target={{ type: "plan", id: planId }}
              role={owner ? "owner" : "editor"}
              allowCopy={view.allowCopy}
              online={view.online}
            />
          </section>
        )}

        <section className="flex flex-wrap items-center gap-1 border-t border-line pt-3">
          {/* A briefing's copying is only "Allow copies"; a sketch's menu is also where it's copied and downloaded. */}
          {collaborative && owner && (
            <Toggle
              checked={view.allowCopy}
              disabled={busy || !view.online}
              onChange={(allow) => void act(() => call(`/api/plans/${planId}/settings`, { method: "PATCH", body: JSON.stringify({ allowCopy: allow }) }))}
            >
              Others can save a copy
            </Toggle>
          )}
          {!collaborative && canCopy && (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || !view.online}
                onClick={() =>
                  void act(async () => {
                    const copy = await call<{ url: string }>(`/api/plans/${planId}/copy`, { method: "POST", body: "{}" });
                    setOpen(false);
                    router.push(copy.url);
                  })
                }
              >
                <Copy /> Save a copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => downloadPlanFile([plan])}>
                <Download /> Download
              </Button>
            </>
          )}
          <span className="ml-auto" />
          {!owner && <ReportButton subject={{ plan: planId }} compact={false} />}
          {/* An owner on their own would only delete it by leaving, so they get Delete alone. */}
          {(!owner || members.length > 1) && (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost" disabled={busy || !view.online}>
                  <LogOut /> Leave
                </Button>
              }
              title={`Leave ${plan.name}?`}
              description={owner ? `The ${noun} passes to the next member (editors first).` : "You can join again only with a new invite."}
              confirmLabel="Leave"
              onConfirm={() =>
                void act(async () => {
                  await call(`/api/plans/${planId}/leave`, { method: "POST", body: "{}" });
                  onLeft();
                })
              }
            />
          )}
          {/* A briefing's Delete is in its Edit dialog, so this window is only about sharing. */}
          {owner && !collaborative && (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost" className="text-red-300 hover:text-red-200" disabled={busy || !view.online}>
                  <Trash2 /> Delete {noun}
                </Button>
              }
              title={`Delete ${plan.name}?`}
              description="It is deleted for everyone, and its links stop working. This cannot be undone."
              confirmLabel="Delete for everyone"
              onConfirm={() =>
                void act(async () => {
                  await call(`/api/plans/${planId}`, { method: "DELETE" });
                  onLeft();
                })
              }
            />
          )}
        </section>
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Deletes an account plan for everyone (owner only). */
export async function deleteAccountPlan(planId: string) {
  await call(`/api/plans/${encodeURIComponent(planId)}`, { method: "DELETE" });
}
