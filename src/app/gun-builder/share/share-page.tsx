"use client";

import Image from "@/app/lib/navigation/image";
import { trackUsage } from "@/app/lib/usage/track";
import Link from "@/app/lib/navigation/link";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { AlertTriangle, Download, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { createBuild, findOrCreateBuild, usePriceSources } from "@/app/lib/builds/store";
import { decodeBuildSharePayload, type DecodedSharedBuild } from "@/app/lib/builds/share";
import { collectItemIds, countParts } from "@/app/lib/builds/tree";
import { computeStats, isDetailed } from "@/app/lib/builds/stats";
import { layoutBuild } from "@/app/lib/builds/tree-layout";
import { useAmmoItems, useGunItems, usePurchaseContext } from "@/app/lib/cache/gunBuilderHooks";
import { ammoFits, ammoOptions } from "@/app/lib/builds/ammo";
import { formatDamage } from "@/app/components/gun-builder/ammo-picker";
import { formatRub } from "@/app/components/gun-builder/format";
import { MAX_BUILD_NAME_LENGTH } from "@/app/lib/builds/limits";
import { useDocumentTitle } from "@/app/components/gun-builder/use-document-title";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";

type Decoded =
  | { payload: string; status: "ready"; build: DecodedSharedBuild }
  | { payload: string; status: "error"; message: string };

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function readPayload() {
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("b") ?? "";
}

export function SharedBuildPage() {
  const router = useRouter();
  const payload = useSyncExternalStore(subscribeHash, readPayload, () => null);
  const [decoded, setDecoded] = useState<Decoded | null>(null);
  const [autoOpenError, setAutoOpenError] = useState("");

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    const autoOpen = new URLSearchParams(window.location.search).get("open") === "1";
    decodeBuildSharePayload(payload)
      .then((build) => {
        if (cancelled) return;
        if (autoOpen) {
          try {
            const name = (build.name || "Imported build").slice(0, MAX_BUILD_NAME_LENGTH);
            const { build: opened, created } = findOrCreateBuild(name, build.weaponId, build.root, build.ammoId);
            if (created) trackUsage("build.import", { subject: build.weaponId });
            router.replace(`/gun-builder/${opened.id}`);
            return;
          } catch (reason) {
            setAutoOpenError(reason instanceof Error ? reason.message : "Could not open this build in the gun builder.");
          }
        }
        setDecoded({ payload, status: "ready", build });
      })
      .catch(() => {
        if (!cancelled) {
          setDecoded({
            payload,
            status: "error",
            message: "This link is damaged or was created by an incompatible version. Ask for a fresh link.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [payload, router]);

  if (payload === "") {
    return <ShareError message="This shared build link is missing its build data. Make sure you copied the whole link." />;
  }
  const current = decoded?.payload === payload ? decoded : null;
  if (!current) return <ShareSkeleton />;
  if (current.status === "error") return <ShareError message={current.message} />;
  return <SharedBuildPreview build={current.build} initialError={autoOpenError} />;
}

function ShareSkeleton() {
  return (
    <div className="flex w-full max-w-xl flex-col gap-4" aria-busy="true">
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function ShareError({ message }: { message: string }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-16 text-center">
      <AlertTriangle className="h-6 w-6 text-accent-hi" />
      <h1 className="text-2xl font-black uppercase tracking-widest text-ink-title">Can&apos;t open build</h1>
      <p className="text-sm text-ink-muted">{message}</p>
      <Button asChild variant="outline">
        <Link href="/gun-builder">Go to your builds</Link>
      </Button>
    </div>
  );
}

/** A shared build's summary. `actions` replaces the "Save to my builds" buttons (the /s/ page has its own). */
export function SharedBuildPreview({
  build,
  actions,
  label = "Shared build",
  initialError = "",
}: {
  build: DecodedSharedBuild;
  actions?: ReactNode;
  label?: string;
  initialError?: string;
}) {
  const router = useRouter();
  const ids = useMemo(() => collectItemIds(build.root), [build.root]);
  const { items, loading, error, retry } = useGunItems(ids, "full");
  const priceSources = usePriceSources();
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState(initialError);
  const weapon = items.get(build.weaponId);
  const ammoIds = useMemo(() => (build.ammoId ? [build.ammoId] : []), [build.ammoId]);
  const { items: ammoItems } = useAmmoItems(ammoIds);
  const ammo = build.ammoId ? ammoItems.get(build.ammoId) : undefined;
  const pricing = usePurchaseContext(build.weaponId, isDetailed(weapon) ? weapon.defaultPresetId : null, items);
  const stats = computeStats(
    build.root,
    items,
    priceSources,
    ammo && ammoFits(ammo.id, ammoOptions(build.root, items)) ? ammo : null,
    pricing
  );
  const parts = countParts(build.root);
  const rows = layoutBuild(build.root, items).nodes.filter((node) => node.kind === "item");
  const name = build.name || weapon?.name.slice(0, MAX_BUILD_NAME_LENGTH) || "Shared build";
  useDocumentTitle(`${name} · Shared build`);

  function handleImport() {
    setImporting(true);
    setImportError("");
    try {
      const created = createBuild(name, build.weaponId, build.root, build.ammoId);
      trackUsage("build.import", { subject: build.weaponId });
      router.replace(`/gun-builder/${created.id}`);
    } catch (reason) {
      setImporting(false);
      setImportError(reason instanceof Error ? reason.message : "Could not save this build.");
    }
  }

  const summary = [
    { label: "Ergo", value: stats.ergonomics === null ? "—" : String(Math.round(stats.ergonomics)) },
    { label: "Recoil V", value: stats.recoilVertical === null ? "—" : String(Math.round(stats.recoilVertical)) },
    { label: "Recoil H", value: stats.recoilHorizontal === null ? "—" : String(Math.round(stats.recoilHorizontal)) },
    { label: "Weight", value: `${stats.weight.toFixed(2)} kg` },
    { label: "Cost", value: formatRub(stats.costRUB) },
  ];

  return (
    <div className="flex w-full max-w-xl flex-col gap-4">
      <p className="text-2xs font-bold uppercase tracking-widest text-accent">{label}</p>

      <div className="flex items-center gap-4 border border-line bg-panel p-3">
        <span className="flex h-16 w-24 shrink-0 items-center justify-center bg-base">
          {weapon?.gridImageLink ? (
            <Image src={weapon.gridImageLink} alt="" width={96} height={64} className="h-full w-full object-contain p-0.5" />
          ) : loading ? (
            <span className="h-10 w-16 animate-shimmer" />
          ) : null}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-xl font-black uppercase tracking-widest text-ink-title">{name}</h1>
          <p className="truncate text-sm text-ink-muted">
            {weapon?.name ?? (loading ? "Loading weapon…" : "Unknown weapon")} · {parts} part{parts === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-3 gap-px border border-line bg-line sm:grid-cols-5">
        {summary.map((entry) => (
          <div key={entry.label} className="bg-panel px-3 py-2">
            <dt className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{entry.label}</dt>
            <dd className="truncate text-sm font-black tabular-nums text-ink-title">
              {loading ? <span className="mt-1 block h-4 w-12 animate-shimmer" /> : entry.value}
            </dd>
          </div>
        ))}
      </dl>

      {build.ammoId && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-line bg-panel px-3 py-2 text-sm">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Ammo</span>
          {ammo ? (
            <ItemRundownLink item={ammo} prefetch={false} className="min-w-0 truncate text-ink-strong hover:text-ink-title hover:underline">
              {ammo.name}
            </ItemRundownLink>
          ) : (
            <span className="text-ink-muted">Loading…</span>
          )}
          {ammo && (
            <span className="text-xs tabular-nums text-ink-muted">
              Pen {ammo.penetrationPower} · Dmg {formatDamage(ammo)}
            </span>
          )}
        </p>
      )}

      {actions ?? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button onClick={handleImport} disabled={importing} className="sm:flex-1">
            {importing ? <LoaderCircle className="animate-spin" /> : <Download />}
            Save to my builds
          </Button>
          <Button asChild variant="outline">
            <Link href="/gun-builder">Cancel</Link>
          </Button>
        </div>
      )}
      {(importError || error) && (
        <div role="alert" className="flex items-center justify-between gap-2 border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          <span>{importError || "Part details could not be loaded. You can still save the build."}</span>
          {error && !importError && (
            <Button size="sm" variant="outline" onClick={retry}>
              Retry
            </Button>
          )}
        </div>
      )}

      {parts > 0 && (
        <section aria-label="Parts" className="border border-line bg-panel">
          <h2 className="border-b border-line px-3 py-2 text-3xs font-bold uppercase tracking-widest text-ink-muted">
            Parts
          </h2>
          <ul>
            {rows.map((node) => {
              const item = node.itemId ? items.get(node.itemId) : undefined;
              return (
                <li
                  key={node.id}
                  className="flex items-center gap-3 border-t border-raised-2 px-3 py-1.5 first:border-t-0"
                  style={{ paddingLeft: 12 + Math.min(node.path.length - 1, 6) * 12 }}
                >
                  <span className="flex h-8 w-10 shrink-0 items-center justify-center bg-base">
                    {item?.gridImageLink && (
                      <Image src={item.gridImageLink} alt="" width={40} height={32} className="h-full w-full object-contain p-0.5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    {item ? (
                      <ItemRundownLink
                        item={item}
                        prefetch={false}
                        className="block truncate text-sm text-ink-strong hover:text-ink-title hover:underline"
                      >
                        {item.name}
                      </ItemRundownLink>
                    ) : (
                      <span className="block truncate text-sm text-ink-strong">{loading ? "Loading…" : "Unavailable item"}</span>
                    )}
                    {node.slot && <span className="block truncate text-3xs uppercase tracking-widest text-ink-dim">{node.slot.name}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
