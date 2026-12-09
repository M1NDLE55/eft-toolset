import {
  getGunPartLookup,
  getItemCategories,
  getItemFacets,
  getPreset,
  getWeaponBuildTasks,
  type WeaponBuildTask,
} from "@/app/lib/api/tarkov-server";
import type { GameMode } from "@/components/game-mode/mode";
import { isItemSlug } from "@/app/lib/item-links";
import { sharedAcrossRequests } from "@/app/lib/server/platform";
import { BEST_BUILD_PRICES, describeBuild, type DescribedBuild } from "./best-builds";
import { solveGunsmith, type GunsmithContext, type RequirementCheck } from "./gunsmith";
import { listForWeapon, readGunsmithWiki, resolveGunsmithBuild, type WikiPartSource } from "./gunsmith-wiki";
import { releaseOptimizerSlot, waitForOptimizerSlot } from "./optimizer-slots";
import { reconstructPresetTree } from "./presets";
import { presetParts } from "./purchase";
import type { PartLookup } from "./resolve";
import type { QuestWikiPageImage } from "@/app/lib/wiki/quest-wiki";

export interface GunsmithTaskSummary {
  id?: string;
  slug: string;
  name: string;
  trader: string | null;
  minPlayerLevel: number;
  faction: string | null;
  weapons: string[];
  /** Weapon thumbnails and slugs matching `weapons`, for richer task cards. */
  weaponItems?: { shortName: string; slug: string | null; gridImageLink: string | null }[];
  /** Gunsmith Master parts, the per-weapon Gunsmith tasks, or other tasks that need a build. */
  group: "master" | "weapon" | "other";
  /** For ordering Gunsmith Master parts: the part number. */
  part: number | null;
}

export interface NamedLink {
  name: string;
  slug: string | null;
}

export interface GunsmithObjectiveView {
  weapon: NamedLink & { id: string; shortName: string; gridImageLink: string | null };
  requiredParts: NamedLink[];
  requiredCategories: string[];
  checks: RequirementCheck[];
  /** A build that passes every check the data can make, or null. */
  build: DescribedBuild | null;
  /** The preset with the required parts installed, to start from in the gun builder. */
  start: DescribedBuild;
  /** Without a build: required parts and categories the closest attempt still lacks. */
  missingParts: string[];
  missingCategories: string[];
  /** Where `build` comes from: the wiki's shopping list, or the optimiser when that misses; null without a build. */
  buildSource: "wiki" | "optimizer" | null;
  /** Where the wiki says to buy each part on its list, by item id; absent when the wiki has no list for the weapon. */
  partSources?: Record<string, WikiPartSource>;
}

/** The task's wiki page: notes, reference pictures and what its CC BY-NC-SA credit needs. */
export interface GunsmithWikiView {
  title: string;
  url: string;
  lastEdited: string;
  snapshotDate: string;
  notes: string[];
  images: QuestWikiPageImage[];
}

export interface GunsmithTaskView {
  task: Omit<WeaponBuildTask, "objectives"> & { slug: string };
  gameMode: GameMode;
  objectives: GunsmithObjectiveView[];
  wiki?: GunsmithWikiView | null;
}

function summarize(task: WeaponBuildTask, lookup: PartLookup): GunsmithTaskSummary {
  const master = /^Gunsmith Master - Part (\d+)/i.exec(task.name);
  return {
    id: task.id,
    slug: task.normalizedName,
    name: task.name,
    trader: task.trader,
    minPlayerLevel: task.minPlayerLevel,
    faction: task.faction,
    weapons: task.objectives.map((objective) => lookup.get(objective.weaponId)?.shortName ?? "Weapon"),
    weaponItems: task.objectives.map((objective) => {
      const item = lookup.get(objective.weaponId);
      const slug = item?.normalizedName && isItemSlug(item.normalizedName) ? item.normalizedName : null;
      return {
        shortName: item?.shortName ?? "Weapon",
        slug,
        gridImageLink: item?.gridImageLink ?? null,
      };
    }),
    group: master ? "master" : /^Gunsmith\b/i.test(task.name) ? "weapon" : "other",
    part: master ? Number(master[1]) : null,
  };
}

const GROUP_ORDER = { master: 0, weapon: 1, other: 2 } as const;

export async function listGunsmithTasks(gameMode: GameMode): Promise<GunsmithTaskSummary[]> {
  const [tasks, lookup] = await Promise.all([getWeaponBuildTasks(gameMode), getGunPartLookup(gameMode)]);
  return tasks
    .filter((task) => isItemSlug(task.normalizedName))
    .map((task) => summarize(task, lookup))
    .sort(
      (a, b) =>
        GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || (a.part ?? 0) - (b.part ?? 0) || a.name.localeCompare(b.name)
    );
}

function link(lookup: PartLookup, id: string): NamedLink {
  const item = lookup.get(id);
  const slug = item?.normalizedName && isItemSlug(item.normalizedName) ? item.normalizedName : null;
  return { name: item?.name ?? id, slug };
}

async function computeTask(gameMode: GameMode, task: WeaponBuildTask): Promise<GunsmithTaskView> {
  const [lookup, facets, categories, wiki] = await Promise.all([
    getGunPartLookup(gameMode),
    getItemFacets(gameMode),
    getItemCategories(gameMode),
    readGunsmithWiki(task),
  ]);
  const inCategory = (itemId: string, categoryId: string) => {
    const category = categories.get(categoryId);
    return Boolean(category && facets.byId.get(itemId)?.categories.includes(category.normalizedName));
  };
  const objectives: GunsmithObjectiveView[] = [];
  for (const objective of task.objectives) {
    const weapon = lookup.get(objective.weaponId);
    if (!weapon) continue;
    const presetId = weapon.defaultPresetId;
    const contents = presetId ? await getPreset(gameMode, presetId) : null;
    const preset = presetParts(weapon.id, contents, lookup);
    const context: GunsmithContext = { lookup, sources: BEST_BUILD_PRICES, inCategory, preset };
    const presetRoot = contents ? reconstructPresetTree(weapon.id, contents, lookup) : null;
    const list = wiki ? listForWeapon(wiki.lists, weapon, lookup) : null;
    const result = await resolveGunsmithBuild(objective, presetRoot, context, list, async () => {
      await waitForOptimizerSlot();
      try {
        return await solveGunsmith(objective, presetRoot, context);
      } finally {
        releaseOptimizerSlot();
      }
    });
    const pricing = { limits: null, preset };
    const label = task.objectives.length > 1 ? `${task.name} (${weapon.shortName})` : task.name;
    objectives.push({
      weapon: { ...link(lookup, weapon.id), id: weapon.id, shortName: weapon.shortName, gridImageLink: weapon.gridImageLink },
      requiredParts: objective.containsAll.map((id) => link(lookup, id)),
      requiredCategories: objective.containsCategory.map((id) => categories.get(id)?.name ?? id),
      checks: result.check.checks,
      build: result.build ? await describeBuild(label, result.build, lookup, pricing) : null,
      start: await describeBuild(`${label} (start)`, result.start, lookup, pricing),
      missingParts: result.check.missingParts.map((id) => lookup.get(id)?.name ?? id),
      missingCategories: result.check.missingCategories.map((id) => categories.get(id)?.name ?? id),
      buildSource: result.source,
      ...(result.wiki ? { partSources: result.wiki.partSources } : {}),
    });
  }
  const { objectives: _objectives, ...rest } = task;
  return {
    task: { ...rest, slug: task.normalizedName },
    gameMode,
    objectives,
    wiki: wiki
      ? {
          title: wiki.title,
          url: wiki.url,
          lastEdited: wiki.lastEdited,
          snapshotDate: wiki.snapshotDate,
          notes: wiki.notes,
          images: wiki.images,
        }
      : null,
  };
}

const CACHE_TTL_MS = 60 * 60_000;
const cache = new Map<string, { at: number; lookup: PartLookup; value: Promise<GunsmithTaskView> }>();

/** One task's requirements and solved builds, kept for an hour per instance. */
export async function getGunsmithTask(gameMode: GameMode, slug: string): Promise<GunsmithTaskView | null> {
  const task = (await getWeaponBuildTasks(gameMode)).find((entry) => entry.normalizedName === slug);
  if (!task) return null;
  const lookup = await getGunPartLookup(gameMode);
  const key = `${gameMode}/${slug}`;
  const cached = cache.get(key);
  if (cached && cached.lookup === lookup && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  const value = sharedAcrossRequests(computeTask(gameMode, task));
  cache.set(key, { at: Date.now(), lookup, value });
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}
