import type { RaidPlan } from "@/app/lib/maps/types";
import { getPlan } from "@/app/lib/maps/store";
import { readDraft, mapDraftSlot } from "@/app/lib/maps/draft-store";
import { readPlan } from "@/app/lib/account-sync/plan-cache";
import { contentOf } from "@/app/lib/sharing/plan-doc";
import type { AccountLibrary } from "@/app/lib/account-sync/account-library";
import { createId } from "@/app/lib/id";

export type SketchMarks = Pick<RaidPlan, "route" | "drawings" | "notes">;

/** Where a sketch to bring into a briefing comes from. */
export type SketchSource =
  | { kind: "draft"; mapKey: string }
  | { kind: "local"; id: string }
  | { kind: "account"; planId: string };

/**
 * The route, drawings and notes of a sketch: a map page's unsaved drawing, a sketch in this
 * browser, or an account sketch as cached in this browser. Undefined when it can't be read.
 */
export async function readSketchMarks(source: SketchSource, library: AccountLibrary | null): Promise<SketchMarks | undefined> {
  if (source.kind === "draft") return readDraft(mapDraftSlot(source.mapKey));
  if (source.kind === "local") return getPlan(source.id);
  if (!library) return undefined;
  const cached = await readPlan(library.database, source.planId);
  const doc = cached?.state?.doc ?? cached?.offlineCopy?.doc;
  if (doc) return contentOf(doc);
  return cached?.pendingCreate?.content;
}

/** The plan with a sketch's marks added to its own, each with a fresh id. */
export function withSketchMarks<T extends SketchMarks>(plan: T, marks: SketchMarks): T {
  return {
    ...plan,
    route: [...plan.route, ...marks.route.map((waypoint) => ({ ...waypoint, id: createId() }))],
    drawings: [...plan.drawings, ...marks.drawings.map((drawing) => ({ ...drawing, id: createId() }))],
    notes: [...plan.notes, ...marks.notes.map((note) => ({ ...note, id: createId() }))],
  };
}
