/**
 * Sketches and raid plans share one document (the map, its layers, route, drawings and notes), stored
 * the same way in the browser and in an account. A raid plan is marked by two kinds of layer id:
 *
 * - `raid:plan` says the document is a raid plan, so it opens in the Raid Planner even with no quests.
 * - `quest:<id>` is one quest picked for the raid, in the order they were added.
 *
 * Layer ids already sync live (layer.on / layer.off ops), survive share links, plan files, backups and
 * copies, and the map ignores ids it doesn't draw, so a raid plan needs nothing new from the server.
 * Everything that reads or writes this encoding goes through this module.
 */

export const RAID_PLAN_LAYER = "raid:plan";
export const QUEST_LAYER_PREFIX = "quest:";
/** The most quests one raid plan holds. */
export const MAX_RAID_QUESTS = 12;
/** Longest quest id kept (tarkov.dev ids are 24 characters); a layer id may be 120. */
const MAX_QUEST_ID_LENGTH = 100;

interface HasLayers {
  enabledLayers: readonly string[];
}

export type DocumentKind = "sketch" | "raid";

export function documentKind(plan: HasLayers): DocumentKind {
  return isRaidPlan(plan) ? "raid" : "sketch";
}

export function isRaidPlan(plan: HasLayers): boolean {
  return plan.enabledLayers.includes(RAID_PLAN_LAYER);
}

export function isRaidLayer(id: string): boolean {
  return id === RAID_PLAN_LAYER || id.startsWith(QUEST_LAYER_PREFIX);
}

/** The quests picked for a raid, in order. */
export function raidQuestIds(plan: HasLayers): string[] {
  return plan.enabledLayers.filter((id) => id.startsWith(QUEST_LAYER_PREFIX)).map((id) => id.slice(QUEST_LAYER_PREFIX.length));
}

/** The layers that draw on the map: everything but the raid plan's own markers. */
export function mapLayers(layers: readonly string[]): string[] {
  return layers.filter((id) => !isRaidLayer(id));
}

/** The layers of a raid plan with these quests (deduplicated, capped, invalid ids dropped). */
export function raidLayers(layers: readonly string[], questIds: readonly string[]): string[] {
  const quests = [...new Set(questIds)]
    .filter((id) => id && id.length <= MAX_QUEST_ID_LENGTH)
    .slice(0, MAX_RAID_QUESTS)
    .map((id) => `${QUEST_LAYER_PREFIX}${id}`);
  return [RAID_PLAN_LAYER, ...quests, ...mapLayers(layers)];
}

/** The plan as a raid plan with these quests. */
export function withRaidQuests<T extends HasLayers>(plan: T, questIds: readonly string[]): T {
  return { ...plan, enabledLayers: raidLayers(plan.enabledLayers, questIds) };
}

/** The plan as a plain sketch: its map layers only. */
export function asSketch<T extends HasLayers>(plan: T): T {
  return isRaidPlan(plan) || plan.enabledLayers.some(isRaidLayer) ? { ...plan, enabledLayers: mapLayers(plan.enabledLayers) } : plan;
}

/** Where a document opens: a sketch on Maps, a raid plan in the Raid Planner; `account` for an account's copy. */
/**
 * An account plan's page, for the server, which doesn't always have its content: with content, the
 * page for its kind; otherwise `fallback`'s. Each page sends the other kind on in the browser.
 */
export function accountPlanPath(id: string, plan: HasLayers | null, fallback: DocumentKind = "sketch"): string {
  return documentPath(sentKind(plan, fallback), id, true);
}

/** The kind of content sent to the server, which may not be checked yet: `fallback` when it has no layer list. */
export function sentKind(plan: HasLayers | null, fallback: DocumentKind = "sketch"): DocumentKind {
  return plan && Array.isArray(plan.enabledLayers) ? documentKind(plan) : fallback;
}

export function documentPath(kind: DocumentKind, id: string, account: boolean): string {
  const encoded = encodeURIComponent(id);
  if (kind === "raid") return account ? `/briefing/p/${encoded}` : `/briefing/${encoded}`;
  return account ? `/maps/p/${encoded}` : `/maps/sketch/${encoded}`;
}
