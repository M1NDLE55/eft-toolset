"use client";

import Link from "@/app/lib/navigation/link";
import { trackUsage } from "@/app/lib/usage/track";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { Copy, Download, FileUp, Map as MapIcon, Plus, Trash2 } from "lucide-react";
import type { MapConfig, RaidPlan } from "@/app/lib/raid-planner/types";
import { getMapConfig } from "@/app/lib/raid-planner/maps-config";
import { deletePlan, duplicatePlan, importPlans, startPlan, usePlans } from "@/app/lib/raid-planner/store";
import { activeLibrary, useAccountView } from "@/app/lib/account-sync/account-session";
import { AccountPlanRows } from "./account-plans";
import { downloadPlanFile, readPlanFile } from "@/app/lib/raid-planner/plan-file";
import { formatDistance, routeLength } from "@/app/lib/raid-planner/route-distance";
import { prefetchMap } from "@/app/lib/raid-planner/prefetch";
import { MAX_PLAN_NAME_LENGTH, MAX_PLANS } from "@/app/lib/raid-planner/limits";
import { capMessage } from "@/app/lib/storage/caps";
import { LibraryPlaceLine } from "@/app/components/account/nudges";
import { getDefaultLayers } from "@/app/lib/raid-planner/layer-options";
import { useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { useGameMode } from "@/components/game-mode/context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { MapLinks, MapPicker } from "@/app/components/raid-planner/map-picker";
import { focusRing } from "@/app/components/raid-planner/ui";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The raid planner's home: your plans and the maps; children (the questions) follow them. */
export function PlansHome({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const plans = usePlans();
  const account = useAccountView();
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const atCap = hydrated && !account ? capMessage("raid plans", plans.length, MAX_PLANS) : null;

  function run(action: () => void, fallback: string) {
    setNotice("");
    try {
      action();
      setActionError("");
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : fallback);
    }
  }

  async function importFile(file: File | undefined) {
    if (!file || importing) return;
    setImporting(true);
    setNotice("");
    try {
      const read = await readPlanFile(file);
      const library = activeLibrary();
      if (library) {
        // Signed in, a plan file restores to the account, subject to its limits (§7.6).
        const response = await library.request("/api/library/import", {
          method: "POST",
          body: JSON.stringify({ origin: "restore", items: read.slice(0, 50).map((plan) => ({ type: "plan", value: plan })) }),
        });
        const body = (await response.json()) as { results?: { status: string; message?: string }[]; error?: { message: string } };
        if (!response.ok || !body.results) throw new Error(body.error?.message ?? "Could not import this file.");
        const created = body.results.filter((result) => result.status === "created").length;
        const skipped = body.results.filter((result) => result.status === "duplicate").length;
        const failed = body.results.filter((result) => result.status !== "created" && result.status !== "duplicate");
        await library.catchUp();
        setActionError(failed.length ? `${failed.length} couldn't be imported: ${failed[0].message ?? failed[0].status}` : "");
        setNotice(`Imported ${plural(created, "plan")} from ${file.name}${skipped ? ` (${skipped} already in your account)` : ""}.`);
        return;
      }
      const imported = importPlans(read);
      setActionError("");
      setNotice(`Imported ${plural(imported.length, "plan")} from ${file.name}.`);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Could not import this file.");
    } finally {
      setImporting(false);
    }
  }

  function isFileDrag(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function handleCreate(config: MapConfig) {
    setNotice("");
    startPlan(createName.trim() || `${config.name} raid`, config.key, getDefaultLayers(config, null))
      .then((url) => {
        trackUsage("plan.create", { subject: config.key });
        setCreateOpen(false);
        setActionError("");
        router.push(url);
      })
      .catch((reason: unknown) => setActionError(reason instanceof Error ? reason.message : "Could not create this plan."));
  }

  const createDialog = (
    <Dialog
      open={createOpen}
      onOpenChange={(open) => {
        setCreateOpen(open);
        if (open) setCreateName("");
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden />
          New plan
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>New plan</DialogTitle>
          <DialogDescription>Name it, then pick the map. You can rename it later.</DialogDescription>
        </DialogHeader>
        <Input
          value={createName}
          maxLength={MAX_PLAN_NAME_LENGTH}
          aria-label="Plan name"
          onChange={(event) => setCreateName(event.target.value)}
          placeholder="Plan name (optional)"
          className="shrink-0 max-sm:text-base"
        />
        <div className="-mx-1 min-h-0 overflow-y-auto px-1 pb-1">
          <MapPicker onPick={handleCreate} />
        </div>
        {actionError && createOpen && (
          <p role="alert" className="text-sm text-red-300">
            {actionError}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );

  return (
    <div
      className={cn("relative", PAGE_MAIN)}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        setDragging(false);
        void importFile(event.dataTransfer.files[0]);
      }}
    >
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-accent bg-black/80">
          <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-ink-title">
            <FileUp className="h-5 w-5" aria-hidden />
            Drop a plan file to import it
          </p>
        </div>
      )}
      <div className={PAGE_COLUMN}>
        <PageHeader
          title={
            <>
              Raid planner<span className="sr-only"> and interactive maps for Escape from Tarkov</span>
            </>
          }
          intro="Draw routes, arrows and callouts on interactive maps, then share the plan with your squad as a link."
          actions={
            <>
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  void importFile(file);
                }}
              />
              <Button
                variant="outline"
                onClick={() => fileInput.current?.click()}
                disabled={!hydrated || importing}
                title="Import plans from a .json file"
                className="max-sm:flex-1"
              >
                <FileUp aria-hidden />
                {importing ? "Importing…" : "Import"}
              </Button>
              <Button
                variant="outline"
                onClick={() => run(() => downloadPlanFile(plans), "Could not export your plans.")}
                disabled={!hydrated || plans.length === 0 || Boolean(account)}
                title="Download every plan as a .json file"
                className="max-sm:flex-1"
              >
                <Download aria-hidden />
                Export all
              </Button>
              <div className="max-sm:w-full max-sm:[&>button]:w-full">{createDialog}</div>
            </>
          }
        >
          {hydrated && (account || plans.length > 0) && <LibraryPlaceLine placement="plans-list" count={plans.length} />}
        </PageHeader>

        {actionError && !createOpen && (
          <p role="alert" className="border border-red-900/60 bg-base px-3 py-2 text-sm text-red-200">
            {actionError}
          </p>
        )}
        {atCap && !actionError && (
          <p role="status" className="border border-accent-line bg-accent-deep px-3 py-2 text-sm text-ink">
            {atCap}
          </p>
        )}
        {notice && !actionError && (
          <p role="status" className="border border-accent/50 bg-accent-deep px-3 py-2 text-sm text-ink-title">
            {notice}
          </p>
        )}

        <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
          <h2 id="plans-heading" className={SECTION_HEADING}>
            Your plans
            {account ? ` · ${account.cachedPlans.length}` : hydrated && plans.length > 0 ? ` · ${plans.length}` : ""}
          </h2>
          {account ? (
            <AccountPlanRows view={account} onError={setActionError} />
          ) : !hydrated ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              {[0, 1].map((index) => (
                <div key={index} className="h-16.5 animate-pulse border border-line bg-panel" />
              ))}
            </div>
          ) : plans.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {plans.map((plan) => (
                <PlanRow
                  key={plan.id}
                  plan={plan}
                  onDuplicate={() =>
                    run(() => {
                      const copy = duplicatePlan(plan.id);
                      if (copy) router.push(`/raid-planner/${copy.id}`);
                    }, "Could not duplicate this plan.")
                  }
                  onExport={() => run(() => downloadPlanFile([plan]), "Could not export this plan.")}
                  onDelete={() => run(() => deletePlan(plan.id), "Could not delete this plan.")}
                />
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-start gap-3 border border-dashed border-line-2 p-5">
              <p className="text-sm font-bold uppercase tracking-widest text-ink">No plans yet</p>
              <p className="text-sm text-ink-muted">
                Plans are stored in this browser. Create one, import a plan file, or open a map below to look around
                first.
              </p>
            </div>
          )}
        </section>

        <section aria-labelledby="maps-heading" className="flex flex-col gap-3">
          <h2 id="maps-heading" className={SECTION_HEADING}>
            Interactive Tarkov maps
          </h2>
          <MapLinks />
        </section>
        {children}
      </div>
    </div>
  );
}

function PlanRow({
  plan,
  onDuplicate,
  onExport,
  onDelete,
}: {
  plan: RaidPlan;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const { gameMode } = useGameMode();
  const config = getMapConfig(plan.mapKey);
  const summary = [
    plan.route.length > 1
      ? `${plural(plan.route.length, "waypoint")} (${formatDistance(routeLength(plan.route))})`
      : plural(plan.route.length, "waypoint"),
    plural(plan.drawings.length, "drawing"),
    plural(plan.notes.length, "note"),
  ].join(" · ");

  return (
    <li className="flex items-stretch border border-line-2 bg-base transition-colors hover:border-line-3">
      <Link
        href={`/raid-planner/${plan.id}`}
        onPointerEnter={() => config && prefetchMap(config, gameMode)}
        onFocus={() => config && prefetchMap(config, gameMode)}
        onTouchStart={() => config && prefetchMap(config, gameMode)}
        className={cn("group flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-3 sm:px-4", focusRing)}
      >
        <span className="truncate text-sm font-bold text-ink-strong group-hover:text-accent-hi">
          {plan.name || "Untitled raid"}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-3xs uppercase tracking-widest text-ink-muted">
          <span className="flex items-center gap-1 text-accent">
            <MapIcon className="h-3 w-3" aria-hidden />
            {config?.name ?? "Unknown map"}
          </span>
          <span className="max-sm:hidden">{summary}</span>
          <span>{dateFormat.format(plan.updatedAt)}</span>
        </span>
      </Link>
      <div className="flex shrink-0 items-center border-l border-line">
        <button
          type="button"
          title="Duplicate plan"
          onClick={onDuplicate}
          className={cn(
            "flex h-full min-h-12 w-12 items-center justify-center text-ink-muted transition-colors hover:bg-raised-2 hover:text-ink-strong",
            focusRing
          )}
        >
          <Copy className="h-4 w-4" aria-hidden />
          <span className="sr-only">Duplicate {plan.name}</span>
        </button>
        <button
          type="button"
          title="Download plan file"
          onClick={onExport}
          className={cn(
            "flex h-full min-h-12 w-12 items-center justify-center text-ink-muted transition-colors hover:bg-raised-2 hover:text-ink-strong",
            focusRing
          )}
        >
          <Download className="h-4 w-4" aria-hidden />
          <span className="sr-only">Download {plan.name} as a file</span>
        </button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button
              type="button"
              title="Delete plan"
              className={cn(
                "flex h-full min-h-12 w-12 items-center justify-center text-ink-muted transition-colors hover:bg-[#1a0e0e] hover:text-red-300",
                focusRing
              )}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              <span className="sr-only">Delete {plan.name}</span>
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this plan?</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="font-bold text-ink">{plan.name || "Untitled raid"}</span> will be permanently
                removed from this browser. Shared links keep working.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={onDelete}>Delete</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </li>
  );
}
