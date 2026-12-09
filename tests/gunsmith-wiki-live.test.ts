// @vitest-environment node
// Every Gunsmith task's wiki build checked against live tarkov.dev data. Opt in with
// GUNSMITH_WIKI_LIVE=1 (it fetches from json.tarkov.dev); GUNSMITH_WIKI_LIVE=full also runs the
// whole page computation, optimiser fallback included, and reports where each build came from.
// GUNSMITH_WIKI_MODE=pve or pvp-season (or seasonal) checks those modes instead of PvP.
import { expect, it, vi } from "vitest";
import type { GameMode } from "@/components/game-mode/mode";
import {
  getGunPartLookup,
  getItemCategories,
  getItemFacets,
  getPreset,
  getWeaponBuildTasks,
} from "@/app/lib/api/tarkov-server";
import { BEST_BUILD_PRICES } from "@/app/lib/builds/best-builds";
import type { GunsmithContext } from "@/app/lib/builds/gunsmith";
import { getGunsmithTask } from "@/app/lib/builds/gunsmith-pages";
import { assembleWikiBuild, listForWeapon, matchWikiPart, readGunsmithWiki } from "@/app/lib/builds/gunsmith-wiki";
import { reconstructPresetTree } from "@/app/lib/builds/presets";
import { presetParts } from "@/app/lib/builds/purchase";

const mode = process.env.GUNSMITH_WIKI_LIVE;

it.skipIf(!mode)("every Gunsmith task's wiki build on live tarkov.dev data", { timeout: 30 * 60_000 }, async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const rawMode = process.env.GUNSMITH_WIKI_MODE;
  const gameMode: GameMode =
    rawMode === "pve" ? "pve" : rawMode === "pvp-season" || rawMode === "seasonal" ? "pvp-season" : "regular";
  const [tasks, lookup, facets, categories] = await Promise.all([
    getWeaponBuildTasks(gameMode),
    getGunPartLookup(gameMode),
    getItemFacets(gameMode),
    getItemCategories(gameMode),
  ]);
  const inCategory = (itemId: string, categoryId: string) => {
    const category = categories.get(categoryId);
    return Boolean(category && facets.byId.get(itemId)?.categories.includes(category.normalizedName));
  };
  const lines: string[] = [];
  let pass = 0;
  let total = 0;
  for (const task of tasks) {
    const wiki = await readGunsmithWiki(task);
    for (const objective of task.objectives) {
      total += 1;
      const weapon = lookup.get(objective.weaponId)!;
      const contents = weapon.defaultPresetId ? await getPreset(gameMode, weapon.defaultPresetId) : null;
      const preset = presetParts(weapon.id, contents, lookup);
      const context: GunsmithContext = { lookup, sources: BEST_BUILD_PRICES, inCategory, preset };
      const presetRoot = contents ? reconstructPresetTree(weapon.id, contents, lookup) : null;
      const list = wiki ? listForWeapon(wiki.lists, weapon, lookup) : null;
      const build = list ? assembleWikiBuild(list, objective, presetRoot, context) : null;
      if (build?.check.passes) pass += 1;
      const fails = build?.check.checks.filter((check) => check.status === "fail").map((check) => `${check.name} ${check.actual} ${check.compareMethod} ${check.value}`);
      lines.push(
        `${build?.check.passes ? "PASS" : "MISS"} ${task.name} [${weapon.shortName}] list=${list?.label ?? (list ? "main" : "none")}` +
          (build
            ? ` unmatched=${JSON.stringify(build.unmatched)} unplaced=${JSON.stringify(build.unplaced)} fails=${JSON.stringify(fails)}` +
              ` missingParts=${JSON.stringify(build.check.missingParts.map((id) => lookup.get(id)?.name))} missingCats=${JSON.stringify(build.check.missingCategories)}`
            : "")
      );
      if (list) {
        for (const row of list.rows) {
          const id = matchWikiPart(row, lookup, weapon.id, context);
          if (!id) lines.push(`    unmatched row: ${row.name}`);
        }
      }
    }
  }
  lines.push(`wiki builds passing: ${pass}/${total}`);
  if (mode === "full") {
    const sources = new Map<string, number>();
    for (const task of tasks) {
      const view = await getGunsmithTask(gameMode, task.normalizedName);
      for (const objective of view?.objectives ?? []) {
        const key = objective.buildSource ?? "none";
        sources.set(key, (sources.get(key) ?? 0) + 1);
        lines.push(`  ${key.padEnd(9)} ${task.name} [${objective.weapon.shortName}]`);
      }
    }
    lines.push(`build sources: ${JSON.stringify(Object.fromEntries(sources))}`);
  }
  process.stderr.write(`${lines.join("\n")}\n`);
  expect(total).toBeGreaterThan(0);
});
