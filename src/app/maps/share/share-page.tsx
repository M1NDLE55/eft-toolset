"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { trackUsage } from "@/app/lib/usage/track";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { AlertTriangle, Download, MapPin, MoveUpRight, Route, StickyNote } from "lucide-react";
import type { RaidPlan } from "@/app/lib/maps/types";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { savePlanCopy } from "@/app/lib/maps/store";
import { isRaidPlan } from "@/app/lib/maps/plan-kind";
import { decodePlanSharePayload, type DecodedSharedPlan } from "@/app/lib/maps/share";
import { Button } from "@/components/ui/button";
import { SharedPreview } from "@/app/components/maps/shared-preview";

type Decoded = { payload: string; plan: DecodedSharedPlan } | { payload: string; error: string };

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** /maps/share/<slug>#p=…: a sketch (or briefing) packed into the link, to look at and save a copy of. */
export function SharedSketchPage() {
  const router = useRouter();
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => null
  );
  const payload = hash === null ? null : (new URLSearchParams(hash.replace(/^#/, "")).get("p") ?? "");
  const [decoded, setDecoded] = useState<Decoded | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    decodePlanSharePayload(payload).then(
      (plan) => {
        if (cancelled) return;
        setDecoded(
          getMapConfig(plan.mapKey)
            ? { payload, plan }
            : { payload, error: "This shared sketch uses a map that is no longer available." }
        );
      },
      () => {
        if (!cancelled) setDecoded({ payload, error: "This share link is damaged or incomplete." });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [payload]);

  const current = decoded?.payload === payload ? decoded : null;
  const shared = current && "plan" in current ? current.plan : null;
  const config = shared ? getMapConfig(shared.mapKey) : undefined;

  const previewPlan = useMemo<RaidPlan | null>(
    () =>
      shared && {
        id: "shared-preview",
        createdAt: 0,
        updatedAt: 0,
        ...shared,
      },
    [shared]
  );

  const error =
    payload === ""
      ? "This share link is missing its sketch data. Ask for the full link."
      : current && "error" in current
        ? current.error
        : null;

  function handleImport() {
    if (!shared) return;
    setImporting(true);
    setImportError("");
    savePlanCopy(shared)
      .then((url) => {
        trackUsage("plan.create", { subject: shared.mapKey });
        router.replace(url);
      })
      .catch((reason: unknown) => {
        setImporting(false);
        setImportError(reason instanceof Error ? reason.message : "Couldn't save a copy.");
      });
  }

  if (error) {
    return (
      <div className="flex justify-center px-4 py-10 sm:py-16">
        <div className="flex w-full max-w-lg flex-col gap-4 border border-line-2 bg-base p-5">
          <p className="flex items-center gap-2 text-3xs font-bold uppercase tracking-[0.25em] text-accent-hi">
            <AlertTriangle className="h-4 w-4" aria-hidden />
            {shared && isRaidPlan(shared) ? "Shared briefing" : "Shared sketch"}
          </p>
          <h1 className="text-2xl font-black uppercase tracking-widest">Link can&apos;t be opened</h1>
          <p className="text-sm text-ink-soft">{error}</p>
          <Button asChild variant="outline" className="self-start">
            <Link href="/maps">Go to maps</Link>
          </Button>
        </div>
      </div>
    );
  }

  const stats = shared
    ? [
        { icon: Route, label: "waypoint", value: shared.route.length },
        { icon: MoveUpRight, label: "drawing", value: shared.drawings.length },
        { icon: StickyNote, label: "note", value: shared.notes.length },
      ]
    : [];

  return (
    <div className="flex justify-center p-3 sm:p-6">
      <div className="flex w-full max-w-[min(56rem,var(--page-width))] flex-col gap-4">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-3xs font-bold uppercase tracking-[0.25em] text-accent">{shared && isRaidPlan(shared) ? "Shared briefing" : "Shared sketch"}</p>
            {shared && config ? (
              <>
                <h1 className="line-clamp-2 break-words text-2xl font-black uppercase tracking-widest text-ink-strong sm:text-3xl">
                  {shared.name}
                </h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-3xs uppercase tracking-widest text-ink-muted">
                  <span className="flex items-center gap-1.5">
                    <MapPin className="h-3 w-3" aria-hidden />
                    {config.name}
                  </span>
                  {stats.map(({ icon: Icon, label, value }) => (
                    <span key={label} className="flex items-center gap-1.5">
                      <Icon className="h-3 w-3" aria-hidden />
                      {value} {label}
                      {value === 1 ? "" : "s"}
                    </span>
                  ))}
                </p>
              </>
            ) : (
              <div className="mt-1 flex flex-col gap-2" aria-busy="true">
                <div className="h-8 w-64 max-w-full animate-pulse bg-raised-2" />
                <div className="h-3 w-48 animate-pulse bg-raised-2" />
              </div>
            )}
          </div>
          <div className="flex gap-2 max-sm:[&>*]:flex-1">
            <Button variant="outline" asChild>
              <Link href="/maps">Cancel</Link>
            </Button>
            <Button onClick={handleImport} disabled={!shared || importing}>
              <Download aria-hidden />
              {importing ? "Saving…" : "Save a copy"}
            </Button>
          </div>
        </header>

        {importError && (
          <p role="alert" className="border border-red-900/60 bg-base px-3 py-2 text-sm text-red-200">
            {importError}
          </p>
        )}

        {previewPlan && config ? (
          <SharedPreview config={config} plan={previewPlan} />
        ) : (
          <div className="h-[min(60dvh,40rem)] min-h-72 w-full animate-pulse border border-line-2 bg-well" />
        )}
        <p className="text-xs text-ink-muted">
          Saving keeps a private copy of your own (in your account when signed in). You can edit it freely without changing the original.
        </p>
      </div>
    </div>
  );
}
