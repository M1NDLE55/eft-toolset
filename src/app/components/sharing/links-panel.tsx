"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, Link2Off, LoaderCircle } from "lucide-react";
import { copyText } from "@/app/lib/browser/clipboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented, Stepper, Toggle } from "./link-controls";

/**
 * The links to one account item (§7): create view and copy links (and, for plans, invites), see
 * their status, opens and uses, copy and revoke them. Owners see all of a plan's links; editors see
 * and make only their own viewer invites. Builds and groups have only view and copy links, and
 * copy links are offered only while "Allow copies" is on (otherwise they'd act as view links).
 */
export type LinkTarget = { type: "build" | "item_group" | "plan"; id: string };

export interface LinkInfo {
  code: string;
  url: string;
  access: "view" | "copy" | "invite";
  role?: "editor" | "viewer" | null;
  status: "active" | "expired" | "revoked" | "paused" | "used";
  createdAt: number;
  expiresAt: number | null;
  opens?: number;
  copies?: number;
  uses?: number;
  maxUses?: number | null;
}

type Expiry = number | null;

const VIEW_EXPIRY: { label: string; title: string; value: Expiry }[] = [
  { label: "1d", title: "1 day", value: 1 },
  { label: "7d", title: "7 days", value: 7 },
  { label: "30d", title: "30 days", value: 30 },
  { label: "Never", title: "Never expires", value: null },
];

const INVITE_EXPIRY: { label: string; title: string; value: Expiry }[] = [
  { label: "1h", title: "1 hour", value: 1 / 24 },
  { label: "1d", title: "1 day", value: 1 },
  { label: "7d", title: "7 days", value: 7 },
  { label: "30d", title: "30 days", value: 30 },
];

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? "Something went wrong. Try again.");
  return body;
}

/** What the "Create link" button makes. Invites carry the role they grant. */
type LinkKind = "invite-viewer" | "invite-editor" | "view" | "copy";

const KIND_LABEL: Record<LinkKind, string> = {
  "invite-viewer": "Viewer",
  "invite-editor": "Editor",
  view: "View only",
  copy: "Copy",
};

const KIND_HINT: Record<LinkKind, string> = {
  "invite-viewer": "Joins them as a viewer. They need an account.",
  "invite-editor": "Joins them as an editor. They need an account.",
  view: "Anyone with the link can look. No account needed.",
  copy: "Anyone with the link can look and save their own copy.",
};

export function LinksPanel({
  target,
  role = "owner",
  allowCopy,
  onAllowCopyChange,
  online = true,
  onLinks,
}: {
  target: LinkTarget;
  role?: "owner" | "editor" | "viewer";
  allowCopy: boolean;
  onAllowCopyChange?: (allow: boolean) => Promise<void> | void;
  online?: boolean;
  /** Each time the links load, as after one is made or revoked. */
  onLinks?: (links: LinkInfo[]) => void;
}) {
  const [links, setLinks] = useState<LinkInfo[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<LinkKind | null>(null);
  const [expiry, setExpiry] = useState<number | null | undefined>(undefined);
  const [maxUses, setMaxUses] = useState(1);
  const [copied, setCopied] = useState<string | null>(null);
  const owner = role === "owner";
  const plan = target.type === "plan";

  const [reloads, setReloads] = useState(0);
  const load = () => setReloads((count) => count + 1);
  const onLinksRef = useRef(onLinks);
  useEffect(() => {
    onLinksRef.current = onLinks;
  });

  useEffect(() => {
    if (!online) return;
    let active = true;
    api<{ links: LinkInfo[] }>(`/api/links?type=${target.type}&id=${encodeURIComponent(target.id)}`)
      .then((body) => {
        if (!active) return;
        setLinks(body.links);
        setError("");
        onLinksRef.current?.(body.links);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Links couldn't be loaded.");
      });
    return () => {
      active = false;
    };
  }, [target.type, target.id, online, reloads]);

  // Copy links only do anything with copies allowed, so they're offered only then.
  const kinds: LinkKind[] = plan
    ? owner
      ? ["invite-viewer", "invite-editor", "view", ...(allowCopy ? (["copy"] as const) : [])]
      : role === "editor"
        ? ["invite-viewer"]
        : []
    : owner
      ? [...(allowCopy ? (["copy"] as const) : []), "view"]
      : [];
  const kind = picked && kinds.includes(picked) ? picked : kinds[0];
  const invite = kind === "invite-viewer" || kind === "invite-editor";
  const expiries = invite ? INVITE_EXPIRY : VIEW_EXPIRY;
  const expiresIn = expiry === undefined || !expiries.some((option) => option.value === expiry) ? (invite ? 7 : null) : expiry;

  async function create() {
    if (!kind) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/links", {
        method: "POST",
        body: JSON.stringify({
          target,
          access: invite ? "invite" : kind,
          ...(invite ? { role: kind === "invite-editor" ? "editor" : "viewer", maxUses, expiresIn } : { expiresIn }),
        }),
      });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The link couldn't be made.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(code: string) {
    setBusy(true);
    try {
      await api(`/api/links/${code}`, { method: "DELETE" });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The link couldn't be revoked.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await copyText(url);
      setCopied(url);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("Couldn't copy the link.");
    }
  }

  if (!online) return <p className="text-xs text-ink-muted">Links need a connection.</p>;
  const active = (links ?? []).filter((link) => link.status === "active" || link.status === "paused");
  const inactive = (links ?? []).filter((link) => !active.includes(link));
  const fieldLabel = "text-3xs font-bold uppercase tracking-widest text-ink-muted";

  return (
    <div className="flex flex-col gap-3">
      {kind && (
        <div className="flex flex-col gap-3">
          {kinds.length > 1 && (
            <Segmented fill label="Link type" value={kind} onChange={setPicked} options={kinds.map((choice) => ({ value: choice, label: KIND_LABEL[choice] }))} />
          )}
          <p className="-mt-1 text-xs text-ink-muted">{KIND_HINT[kind]}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className={fieldLabel}>Expires</span>
              <Segmented label="Expires" value={expiresIn} onChange={setExpiry} options={expiries} />
            </div>
            {invite && (
              <div className="flex flex-col gap-1">
                <span className={fieldLabel}>Uses</span>
                <Stepper label="Uses" value={maxUses} min={1} max={50} onChange={setMaxUses} />
              </div>
            )}
            <Button size="sm" className="ml-auto" onClick={() => void create()} disabled={busy}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Link2 />} Create link
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      {links === null && !error && <p className="text-xs text-ink-muted">Loading links…</p>}
      {active.length > 0 && (
        <ul className="flex flex-col gap-2">
          {active.map((link) => (
            <li key={link.code} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-3xs font-bold uppercase tracking-widest text-ink-mid">
                  {link.access === "invite" ? `Invite · ${link.role}` : link.access === "copy" ? "Copy link" : "View-only link"}
                </span>
                {link.status === "paused" && <span className="text-3xs uppercase tracking-widest text-amber-300">Under review</span>}
                <span className="ml-auto text-3xs text-ink-low">
                  {link.access === "invite" ? `${link.uses ?? 0}/${link.maxUses ?? "∞"} used` : `${link.opens ?? 0} opens${link.access === "copy" ? ` · ${link.copies ?? 0} copies` : ""}`}
                  {link.expiresAt ? ` · until ${new Date(link.expiresAt).toLocaleDateString()}` : ""}
                </span>
              </div>
              <div className="flex gap-2">
                <Input readOnly value={link.url} aria-label="Link" onFocus={(event) => event.currentTarget.select()} className="h-9 font-mono text-xs" />
                <Button size="sm" variant="outline" onClick={() => void copy(link.url)} aria-label="Copy link">
                  {copied === link.url ? <Check /> : <Copy />}
                </Button>
                <Button size="sm" variant="outline" onClick={() => void revoke(link.code)} disabled={busy} aria-label="Revoke link" title="Revoke this link (the briefing itself stays)">
                  <Link2Off />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {inactive.length > 0 && (
        <details className="text-xs text-ink-muted">
          <summary className="cursor-pointer">{inactive.length} expired or revoked</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {inactive.map((link) => (
              <li key={link.code}>
                {link.access} · {link.status} · made {new Date(link.createdAt).toLocaleDateString()}
              </li>
            ))}
          </ul>
        </details>
      )}

      {owner && onAllowCopyChange && (
        <Toggle checked={allowCopy} onChange={(allow) => void onAllowCopyChange(allow)}>
          Others can save a copy
        </Toggle>
      )}
    </div>
  );
}
