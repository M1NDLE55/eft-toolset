"use client";

import Link from "@/app/lib/navigation/link";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ChevronRight, Crosshair, Download, FileUp, KeyRound } from "lucide-react";
import { importPlans, usePlans } from "@/app/lib/maps/store";
import { activeLibrary, useAccountView, useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { downloadPlanFile, readPlanFile } from "@/app/lib/maps/plan-file";
import { MAX_PLANS } from "@/app/lib/maps/limits";
import { capMessage } from "@/app/lib/storage/caps";
import { Button } from "@/components/ui/button";
import { MapLinks } from "@/app/components/maps/map-picker";
import { focusRing } from "@/app/components/maps/ui";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";
import { SavedDocuments, savedDocumentsId, useSavedDocumentCount } from "./saved-documents";

function plural(count: number, word: string, words = `${word}s`) {
  return `${count} ${count === 1 ? word : words}`;
}

/** The maps' home: the maps first, then your sketches; children (the questions) follow them. */
export function MapsHome({ children }: { children?: ReactNode }) {
  const hydrated = useHydrated();
  const plans = usePlans();
  const account = useAccountView();
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sketchCount = useSavedDocumentCount("sketch");
  const atCap = hydrated && !account ? capMessage("sketches and briefings", plans.length, MAX_PLANS) : null;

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
        setNotice(`Imported ${plural(created, "sketch", "sketches")} from ${file.name}${skipped ? ` (${skipped} already in your account)` : ""}.`);
        return;
      }
      const imported = importPlans(read);
      setActionError("");
      setNotice(`Imported ${plural(imported.length, "sketch", "sketches")} from ${file.name}.`);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Could not import this file.");
    } finally {
      setImporting(false);
    }
  }

  function isFileDrag(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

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
            Drop a file to import it
          </p>
        </div>
      )}
      <div className={PAGE_COLUMN}>
        <PageHeader
          title={
            <>
              Interactive maps<span className="sr-only"> for Escape from Tarkov</span>
            </>
          }
          intro={
            <>
              Every map with extracts, spawns, bosses, keys and loot. Open one and draw on it right away
              {/* A phone keeps it short, so the maps start sooner. */}
              <span className="max-sm:hidden">: routes, arrows and notes. Save what you draw as a sketch, or share it with a link</span>.
            </>
          }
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
              <AskKnightLink
                prompt="Plan a loot run on Customs for my open quests"
                label="Have Knight plan a route"
                className="max-sm:order-last"
              />
              <Button
                variant="outline"
                onClick={() => fileInput.current?.click()}
                disabled={!hydrated || importing}
                title="Import sketches from a .json file"
                className="max-sm:flex-1"
              >
                <FileUp aria-hidden />
                {importing ? "Importing…" : "Import"}
              </Button>
              <Button
                variant="outline"
                onClick={() => run(() => downloadPlanFile(plans), "Could not export your sketches.")}
                disabled={!hydrated || plans.length === 0 || Boolean(account)}
                title="Download every sketch and briefing as a .json file"
                className="max-sm:flex-1"
              >
                <Download aria-hidden />
                Export all
              </Button>
            </>
          }
        >
          {sketchCount ? (
            <a
              href={`#${savedDocumentsId("sketch")}`}
              className={cn(
                "inline-flex min-h-10 items-center gap-1.5 self-start text-xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline sm:hidden",
                focusRing
              )}
            >
              Your sketches ({sketchCount})
              <ArrowDown className="h-3.5 w-3.5" aria-hidden />
            </a>
          ) : null}
        </PageHeader>

        {actionError && (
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

        <section aria-labelledby="maps-heading" className="flex flex-col gap-3">
          <h2 id="maps-heading" className={SECTION_HEADING}>
            Pick a map
          </h2>
          <MapLinks />
        </section>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Link
            href="/briefing"
            className={cn(
              "group flex items-center gap-3 border border-accent-line bg-accent-deep px-4 py-3 transition-colors hover:border-accent",
              focusRing
            )}
          >
            <Crosshair className="h-5 w-5 shrink-0 text-accent-hi" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-bold text-ink-title">Heading in with quests?</span>
              <span className="text-xs text-ink-mid">
                Raid Briefing puts the map, your quests and the items you need on one page, live for your squad.
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
          </Link>
          <Link
            href="/keys"
            className={cn(
              "group flex items-center gap-3 border border-line bg-panel px-4 py-3 transition-colors hover:border-accent hover:bg-accent-deep",
              focusRing
            )}
          >
            <KeyRound className="h-5 w-5 shrink-0 text-accent-hi" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-bold text-ink-title">Looking for locked doors?</span>
              <span className="text-xs text-ink-mid">
                Browse every key and keycard by map, with live flea and trader prices and the quests that need them.
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
          </Link>
        </div>

        <SavedDocuments
          kind="sketch"
          title="Your sketches"
          onError={setActionError}
          empty={
            <>
              <p className="text-sm font-bold uppercase tracking-widest text-ink">No sketches yet</p>
              <p className="text-sm text-ink-muted">
                Open a map, draw on it and press Save to keep it here. Sketches are stored in this browser; you can also import a file.
              </p>
            </>
          }
        />
        {children}
      </div>
    </div>
  );
}

