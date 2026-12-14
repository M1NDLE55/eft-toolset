"use client";

import Link from "@/app/lib/navigation/link";
import { Copy, Download, Map as MapIcon, Trash2 } from "lucide-react";
import type { RaidPlan } from "@/app/lib/maps/types";
import { MapThumbnail } from "./map-card";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { formatDistance, routeLength } from "@/app/lib/maps/route-distance";
import { prefetchMap } from "@/app/lib/maps/prefetch";
import { documentPath, raidQuestIds, type DocumentKind } from "@/app/lib/maps/plan-kind";
import { useGameMode } from "@/components/game-mode/context";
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
import { focusRing } from "./ui";
import { cn } from "@/lib/utils";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

export function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** One sketch or briefing saved in this browser, with duplicate, download and delete. */
export function DocumentRow({
  plan,
  kind,
  onDuplicate,
  onExport,
  onDelete,
}: {
  plan: RaidPlan;
  kind: DocumentKind;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const { gameMode } = useGameMode();
  const config = getMapConfig(plan.mapKey);
  const quests = raidQuestIds(plan).length;
  const noun = kind === "raid" ? "briefing" : "sketch";
  const untitled = kind === "raid" ? "Untitled raid" : "Untitled sketch";
  const summary = [
    ...(kind === "raid" ? [plural(quests, "quest")] : []),
    plan.route.length > 1
      ? `${plural(plan.route.length, "waypoint")} (${formatDistance(routeLength(plan.route))})`
      : plural(plan.route.length, "waypoint"),
    plural(plan.drawings.length, "drawing"),
    plural(plan.notes.length, "note"),
  ].join(" · ");

  return (
    <li className="flex items-stretch border border-line-2 bg-base transition-colors hover:border-line-3">
      <Link
        href={documentPath(kind, plan.id, false)}
        onPointerEnter={() => config && prefetchMap(config, gameMode)}
        onFocus={() => config && prefetchMap(config, gameMode)}
        onTouchStart={() => config && prefetchMap(config, gameMode)}
        className={cn("group relative flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-3", config && "sm:min-h-20 sm:pl-32", focusRing)}
      >
        <MapThumbnail mapKey={plan.mapKey} className="absolute left-3 top-1/2 hidden -translate-y-1/2 sm:block" />
        <span className="truncate text-sm font-bold text-ink-strong group-hover:text-accent-hi">
          {plan.name || untitled}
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
          title={`Duplicate ${noun}`}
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
          title="Download as a file"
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
              title={`Delete ${noun}`}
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
              <AlertDialogTitle>Delete this {noun}?</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="font-bold text-ink">{plan.name || untitled}</span> will be permanently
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
