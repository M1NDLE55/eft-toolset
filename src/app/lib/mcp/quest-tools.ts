import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { getQuestDetail, getQuestList } from "@/app/lib/api/tarkov-server";
import { readAccountQuestProgress, writeQuestProgress } from "@/app/lib/quests/account-progress";
import { completedDependents, questStates, withPrerequisites, type QuestStatus } from "@/app/lib/quests/availability";
import { findQuestDetail } from "@/app/lib/quests/detail-lookup";
import { filterQuests, filterWikiQuests } from "@/app/lib/quests/filters";
import { questGraph, type QuestGraph } from "@/app/lib/quests/graph";
import { itemsNeeded, stillToDo } from "@/app/lib/quests/items-needed";
import type { QuestDetail, QuestList, QuestProgress, QuestRewards, QuestSummary } from "@/app/lib/quests/types";
import { normalizeText } from "@/app/lib/search/normalize-text";
import { matchQuestStems, questNameKey, questNameMatches, questStem } from "@/app/lib/search/quest-name";
import { env, userOf } from "./account-access";
import { NOT_FOUND } from "@/app/lib/input-error";
import { InputError, round, type GameMode, type Read, type ToolContext } from "./context";
import { optionalProgress } from "./sources";
import { toolDefiner } from "./define-tool";
import { describeWikiQuest, findWikiQuest, listedWikiQuest, publishedWikiQuestSlug, refuseWikiQuestProgress } from "./wiki-quests";
import {
  getQuestInput,
  getQuestOutput,
  getQuestProgressInput,
  getQuestProgressOutput,
  listQuestsInput,
  listQuestsOutput,
  resetQuestProgressInput,
  resetQuestProgressOutput,
  updateQuestProgressInput,
  updateQuestProgressOutput,
  type QuestToolName,
} from "./quest-schemas";

/**
 * The quest tools: the quest list and pages as tools, and the signed-in user's quest progress, read
 * and written through the same account settings the site's quest pages sync (account-progress.ts).
 */

type Args<Shape extends z.ZodRawShape> = z.output<z.ZodObject<Shape>>;
export type ListQuestsArgs = Args<typeof listQuestsInput>;
export type GetQuestArgs = Args<typeof getQuestInput>;
export type GetQuestProgressArgs = Args<typeof getQuestProgressInput>;
export type UpdateQuestProgressArgs = Args<typeof updateQuestProgressInput>;
export type ResetQuestProgressArgs = Args<typeof resetQuestProgressInput>;

const MAX_AVAILABLE_LISTED = 100;
const MAX_ITEMS_LISTED = 150;
const MAX_CANDIDATES = 10;

const questUrl = (context: ToolContext, slug: string | null) => (slug ? `${context.origin}/quests/${encodeURIComponent(slug)}` : null);
const ref = (graph: QuestGraph, id: string) => ({ id, name: graph.byId.get(id)?.name ?? id });

// Progress accepts plural variants, but keeps short words in candidate names.
function progressStem(word: string) {
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s")) return word.slice(0, -1);
  return questStem(word);
}

/**
 * A quest in the list by id, slug, page URL or name: an exact name first (several quests share one,
 * like a quest's USEC and BEAR versions: the user's faction picks, else the first), then a name
 * containing the text when only one does; then the same without a "quest", "task" or "mission" at
 * either end, then without a leading "the" too ("the Shortage quest"). null when nothing matches.
 */
export function resolveQuest(list: QuestList, reference: string, faction: QuestProgress["faction"] = null): QuestSummary | null {
  const graph = questGraph(list.quests);
  const trimmed = reference.trim();
  const fromUrl = /\/quests\/([^/?#]+)/.exec(trimmed)?.[1];
  const key = fromUrl ? decodeURIComponent(fromUrl) : trimmed;
  const direct = graph.byId.get(key) ?? graph.bySlug.get(key) ?? graph.bySlug.get(key.toLowerCase());
  if (direct) return direct;
  // Punctuation and "Pt. 1" are ignored, so "Chemical Part 1" is "Chemical - Part 1" exactly.
  const wanted = questNameKey(key);
  if (!wanted) return null;
  const byFaction = (group: QuestSummary[]) =>
    group.find((quest) => faction && quest.faction === faction) ?? group.find((quest) => !quest.faction) ?? group[0];
  const found = questByName(list, wanted, trimmed, byFaction) ?? questByStems(list, wanted, byFaction);
  if (found) return found;
  // Only when the name as given matches nothing: the same without the words around it ("the Shortage
  // quest"), so a name that resolved before resolves the same way. Word stems only once "the" is gone
  // too, or "the Stick to It quest" would be Stick in the Wheel.
  const noNoun = wanted.replace(/^(?:quest|task|mission) /, "").replace(/ (?:quest|task|mission)$/, "");
  const bare = noNoun.replace(/^(?:the|a|an) /, "");
  if (!bare || bare === wanted) return null;
  return (noNoun !== wanted ? questByName(list, noNoun, trimmed, byFaction) : null) ?? questByName(list, bare, trimmed, byFaction) ?? questByStems(list, bare, byFaction);
}

type ByFaction = (group: QuestSummary[]) => QuestSummary;

/** The quest a name key (questNameKey) names, or is the only name to contain; throws when several do. */
function questByName(list: QuestList, wanted: string, reference: string, byFaction: ByFaction): QuestSummary | null {
  const { exact, matches: partial } = questNameMatches(list.quests, wanted);
  if (exact) return byFaction(partial);
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    const candidates = [...new Set(partial.map((quest) => quest.name))].slice(0, MAX_CANDIDATES);
    throw new InputError(`Several quests match "${reference}": ${candidates.join("; ")}. Give the full name or id.`, { candidates }, { reason: "ambiguous", offered: candidates.length });
  }
  return null;
}

/** The one quest name with a word for every word of the key, by stem ("Checking" is Background Check). */
function questByStems(list: QuestList, wanted: string, byFaction: ByFaction): QuestSummary | null {
  const given = wanted.split(" ").filter((word) => word.length > 2 || /^\d+$/.test(word)).map(progressStem);
  if (!given.length) return null;
  const matches = list.quests.filter((quest) => matchQuestStems(given, questNameKey(quest.name).split(" ").map(progressStem)));
  // Multiple faction variants of the same name are safe to disambiguate. Different names aren't.
  return matches.length && matches.every((quest) => quest.name === matches[0].name) ? byFaction(matches) : null;
}

function requireQuest(list: QuestList, reference: string, faction: QuestProgress["faction"]) {
  const quest = resolveQuest(list, reference, faction);
  if (!quest) throw new InputError(`No quest matches "${reference.trim()}". list_quests searches by name.`, undefined, NOT_FOUND);
  return quest;
}

function rewardText(rewards: QuestRewards, detail: QuestDetail) {
  const name = (id: string) => detail.items[id]?.name ?? id;
  const lines = [
    ...rewards.items.map((entry) => `${entry.count}× ${name(entry.id)}`),
    ...rewards.traderStanding.map((entry) => `${entry.trader} standing ${entry.standing > 0 ? "+" : ""}${entry.standing}`),
    ...rewards.offerUnlocks.map((entry) => `Unlocks ${name(entry.id)} at ${entry.trader}${entry.level ? ` LL${entry.level}` : ""}`),
    ...rewards.skills.map((entry) => `${entry.name} +${entry.level}`),
    ...rewards.traderUnlocks.map((trader) => `Unlocks trader ${trader}`),
    ...rewards.craftUnlocks.map((entry) => `Unlocks craft ${name(entry.id)} (${entry.station}${entry.level ? ` ${entry.level}` : ""})`),
  ];
  return lines;
}

/** What get_quest returns for a quest: the page's content, compact, with item and map names. */
function describeQuest(context: ToolContext, gameMode: GameMode, quest: QuestSummary, detail: QuestDetail | null, list: QuestList) {
  const itemName = (id: string) => detail?.items[id]?.name ?? list.items[id]?.name ?? id;
  const mapName = (key: string) => detail?.maps[key]?.name ?? list.maps[key]?.name ?? key;
  const questName = (id: string) => detail?.quests[id]?.name ?? list.quests.find((entry) => entry.id === id)?.name ?? id;
  const objectives = detail
    ? detail.objectives.map((objective) => ({
        id: objective.id,
        description: objective.description,
        ...(objective.type ? { type: objective.type } : {}),
        ...(objective.count !== null && objective.count > 1 ? { count: objective.count } : {}),
        ...(objective.foundInRaid ? { foundInRaid: true } : {}),
        ...(objective.optional ? { optional: true } : {}),
        ...(objective.maps.length ? { maps: objective.maps.map(mapName) } : {}),
        ...(objective.items.length ? { items: objective.items.map(itemName) } : objective.alternatives > 0 ? { alternatives: objective.alternatives } : {}),
        ...(objective.questItem ? { questItem: objective.questItem.name } : {}),
        ...(objective.requiredKeys.length ? { keys: objective.requiredKeys.map((group) => group.map(itemName)) } : {}),
        ...(objective.locations.length
          ? { locations: objective.locations.map((spot) => ({ map: spot.map, x: round(spot.x, 1), z: round(spot.z, 1), ...(spot.y !== null ? { y: round(spot.y, 1) } : {}) })) }
          : {}),
      }))
    : [...quest.objectives.map((id) => ({ id })), ...quest.optionalObjectives.map((id) => ({ id, optional: true }))];
  return {
    gameMode,
    ...(detail && detail.gameMode !== gameMode ? { fromGameMode: detail.gameMode } : {}),
    id: quest.id,
    name: quest.name,
    url: questUrl(context, quest.slug),
    trader: quest.trader,
    minLevel: quest.minPlayerLevel,
    ...(quest.faction ? { faction: quest.faction } : {}),
    kappa: quest.kappaRequired,
    lightkeeper: quest.lightkeeperRequired,
    experience: quest.experience,
    ...(detail?.wikiLink ? { wikiLink: detail.wikiLink } : {}),
    maps: quest.maps.map(mapName),
    requires: quest.requires.map((requirement) => ({ id: requirement.id, name: questName(requirement.id), status: requirement.status })),
    ...(detail ? { unlocks: detail.unlocks.map((entry) => ({ id: entry.id, name: questName(entry.id), status: entry.status })) } : {}),
    objectives,
    neededItems: quest.needs.map((need) => ({
      name: need.label ?? need.items.map(itemName).join(" or "),
      ...(need.items.length === 1 && need.alternatives === undefined ? { id: need.items[0] } : {}),
      count: need.count,
      foundInRaid: need.foundInRaid,
      objectives: need.objectives,
    })),
    keys: quest.keys.map((entry) => ({ map: entry.map ? mapName(entry.map) : null, keys: entry.keys.map(itemName) })),
    ...(detail ? { rewards: rewardText(detail.rewards, detail) } : {}),
  };
}

function personalState(status: QuestStatus | undefined, graph: QuestGraph) {
  if (!status) return {};
  return {
    state: status.state,
    ...(status.missing.length ? { missing: status.missing.map((requirement) => ref(graph, requirement.id).name) } : {}),
    ...(status.level !== null ? { needsLevel: status.level } : {}),
    ...(status.otherFaction ? { otherFaction: true } : {}),
  };
}

/** Each op applied to progress; also what it added, removed and left contradicted, for the result. */
interface Applied {
  added: string[];
  removed: string[];
  dependents: string[];
}

type ResolvedOp =
  | { op: "complete" | "uncomplete"; quest: string }
  | { op: "tick_objective" | "untick_objective"; objective: string }
  | { op: "set_level"; level: number | null }
  | { op: "set_faction"; faction: QuestProgress["faction"] };

function applyOps(graph: QuestGraph, progress: QuestProgress, ops: ResolvedOp[], applied: Applied): QuestProgress {
  let next = progress;
  for (const op of ops) {
    switch (op.op) {
      case "complete": {
        const completed = new Set(next.completed);
        const added = withPrerequisites(graph, op.quest, next.faction).filter((id) => !completed.has(id));
        applied.added.push(...added);
        applied.removed = applied.removed.filter((id) => !added.includes(id));
        next = { ...next, completed: [...next.completed, ...added] };
        break;
      }
      case "uncomplete":
        if (next.completed.includes(op.quest)) {
          applied.removed.push(op.quest);
          applied.added = applied.added.filter((id) => id !== op.quest);
        }
        next = { ...next, completed: next.completed.filter((id) => id !== op.quest) };
        break;
      case "tick_objective":
        if (!next.objectives.includes(op.objective)) next = { ...next, objectives: [...next.objectives, op.objective] };
        break;
      case "untick_objective":
        next = { ...next, objectives: next.objectives.filter((id) => id !== op.objective) };
        break;
      case "set_level":
        next = { ...next, level: op.level };
        break;
      case "set_faction":
        next = { ...next, faction: op.faction };
        break;
    }
  }
  const completed = new Set(next.completed);
  applied.dependents = [...new Set(applied.removed.flatMap((id) => (completed.has(id) ? [] : completedDependents(graph, id, completed))))];
  return next;
}

const emptyProgress = (): QuestProgress => ({ completed: [], objectives: [], level: null, faction: null });

/**
 * The quest tools' bodies, by name, for registerQuestTools and for tests: each takes its parsed
 * arguments and the call's read.
 */
export function questToolHandlers(context: ToolContext) {
  const loadList = (read: Read, gameMode: GameMode) => read(() => getQuestList(gameMode));

  return {
    async list_quests({ gameMode, query, trader, map, kappa, state, limit, offset }: ListQuestsArgs, { read }: { read: Read }) {
      if (state && !context.userId) throw new InputError("state needs a signed-in user: their progress decides it.");
      const [list, account] = await Promise.all([loadList(read, gameMode), optionalProgress(context, gameMode)]);
      const graph = questGraph(list.quests);
      let traderName: string | undefined;
      if (trader) {
        traderName = list.traders.find((name) => normalizeText(name) === normalizeText(trader));
        if (!traderName) throw new InputError(`Unknown trader "${trader}". Quest givers: ${list.traders.join(", ")}.`, undefined, { reason: "not_found", offered: list.traders.length });
      }
      let mapKey: string | undefined;
      if (map) {
        const wanted = normalizeText(map);
        const found = Object.values(list.maps).find((entry) => normalizeText(entry.key) === wanted || normalizeText(entry.name) === wanted || (entry.page !== null && normalizeText(entry.page) === wanted));
        if (!found) {
          const names = [...new Set(Object.values(list.maps).map((entry) => entry.name))];
          throw new InputError(`Unknown map "${map}". Maps with quests: ${names.join(", ")}.`, undefined, { reason: "not_found", offered: names.length });
        }
        mapKey = found.page ?? found.key;
      }
      const states = account ? questStates(graph, account.progress) : undefined;
      const filter = { text: query, trader: traderName, map: mapKey, kappa, states: state ? [state] : undefined };
      const matches = filterQuests(list, filter, states);
      const wikiQuests = offset === 0 ? filterWikiQuests(list, filter) : [];
      return {
        gameMode,
        total: matches.length,
        nextOffset: offset + limit < matches.length ? offset + limit : null,
        ...(account ? { progressKnown: account.known } : {}),
        quests: matches.slice(offset, offset + limit).map((quest) => ({
          id: quest.id,
          name: quest.name,
          trader: quest.trader,
          minLevel: quest.minPlayerLevel,
          maps: quest.maps.map((key) => list.maps[key]?.name ?? key),
          kappa: quest.kappaRequired,
          ...(quest.faction ? { faction: quest.faction } : {}),
          url: questUrl(context, quest.slug),
          ...(states ? { state: states.get(quest.id)!.state } : {}),
        })),
        ...(wikiQuests.length ? { wikiQuests: wikiQuests.map((quest) => listedWikiQuest(context, quest)) } : {}),
      };
    },

    async get_quest({ quest: asked, gameMode }: GetQuestArgs, { read }: { read: Read }) {
      const [list, account] = await Promise.all([loadList(read, gameMode), optionalProgress(context, gameMode)]);
      const reference = (await read(() => publishedWikiQuestSlug(gameMode, asked))) ?? asked;
      const graph = questGraph(list.quests);
      const named = await findWikiQuest(list, gameMode, reference, "exact");
      if (named) return describeWikiQuest(context, gameMode, named);
      let quest = resolveQuest(list, reference, account?.progress.faction ?? null);
      const partly = quest ? null : await findWikiQuest(list, gameMode, reference, "partial");
      if (partly) return describeWikiQuest(context, gameMode, partly);
      let detail: QuestDetail | null = null;
      if (quest?.slug) {
        detail = await read(() => findQuestDetail(gameMode, quest!.slug!, getQuestDetail));
      } else if (!quest) {
        // A quest only the other mode has, by slug.
        const fromUrl = /\/quests\/([^/?#]+)/.exec(reference)?.[1];
        const slug = (fromUrl ? decodeURIComponent(fromUrl) : reference.trim()).toLowerCase();
        if (/^[a-z0-9-]{1,120}$/.test(slug)) detail = await read(() => findQuestDetail(gameMode, slug, getQuestDetail));
        quest = detail?.quest ?? null;
      }
      if (!quest) throw new InputError(`No quest matches "${asked.trim()}". list_quests searches by name.`, undefined, NOT_FOUND);
      const described = describeQuest(context, gameMode, quest, detail, list);
      if (!account) return described;
      const done = new Set(account.progress.objectives);
      const states = questStates(graph, account.progress);
      return {
        ...described,
        ...personalState(states.get(quest.id), graph),
        progressKnown: account.known,
        objectives: described.objectives.map((objective) => ({ ...objective, done: done.has(objective.id) })),
      };
    },

    async get_quest_progress({ gameMode, includeItemsNeeded }: GetQuestProgressArgs, { read }: { read: Read }) {
      const userId = userOf(context);
      const [list, account] = await Promise.all([loadList(read, gameMode), readAccountQuestProgress(env(), userId, gameMode)]);
      const graph = questGraph(list.quests);
      const { progress } = account;
      const states = questStates(graph, progress);
      const counts = { available: 0, locked: 0, completed: 0, failed: 0 };
      const kappa = { completed: 0, total: 0 };
      const available: QuestSummary[] = [];
      for (const quest of list.quests) {
        const status = states.get(quest.id)!;
        counts[status.state] += 1;
        if (status.state === "available") available.push(quest);
        if (quest.kappaRequired && !status.otherFaction) {
          kappa.total += 1;
          if (status.state === "completed") kappa.completed += 1;
        }
      }
      const needed = includeItemsNeeded ? itemsNeeded(graph, progress, stillToDo, states) : null;
      return {
        gameMode,
        progressKnown: account.known,
        level: progress.level,
        faction: progress.faction,
        completedCount: progress.completed.filter((id) => graph.byId.has(id)).length,
        objectivesDoneCount: progress.objectives.length,
        counts,
        kappa,
        availableQuests: available.slice(0, MAX_AVAILABLE_LISTED).map((quest) => ({ id: quest.id, name: quest.name, trader: quest.trader, ...(quest.maps.length ? { maps: quest.maps.map((key) => list.maps[key]?.name ?? key) } : {}) })),
        ...(available.length > MAX_AVAILABLE_LISTED ? { availableNote: `The first ${MAX_AVAILABLE_LISTED} of ${available.length}; list_quests with state "available" pages through them.` } : {}),
        ...(needed
          ? {
              itemsNeeded: needed.items.slice(0, MAX_ITEMS_LISTED).map((item) => ({
                id: item.id,
                name: list.items[item.id]?.name ?? item.id,
                foundInRaid: item.foundInRaid,
                other: item.other,
                quests: item.quests.map((entry) => ref(graph, entry.id).name),
              })),
              itemsNeededNote: `Items for ${needed.quests} open quests, the most needed first${needed.items.length > MAX_ITEMS_LISTED ? ` (first ${MAX_ITEMS_LISTED} of ${needed.items.length})` : ""}; foundInRaid must be found in raid, other can be bought.${needed.choices.length ? ` ${needed.choices.length} needs accept any of several items and aren't counted.` : ""}${needed.factionVersions ? " No faction is set, so USEC and BEAR versions of a quest count once, the larger need." : ""}`,
            }
          : {}),
        url: `${context.origin}/quests`,
      };
    },

    async update_quest_progress({ ops, gameMode }: UpdateQuestProgressArgs, { read }: { read: Read }) {
      const userId = userOf(context);
      const durable = env();
      const list = await loadList(read, gameMode);
      const graph = questGraph(list.quests);
      // The faction picks between a quest's USEC and BEAR versions; set_faction in the batch counts.
      const setFaction = ops.findLast((op) => op.op === "set_faction");
      const needsFaction = ops.some((op) => op.op === "complete" || op.op === "uncomplete");
      const faction = setFaction
        ? (setFaction.faction ?? null)
        : needsFaction
          ? (await readAccountQuestProgress(durable, userId, gameMode)).progress.faction
          : null;
      for (const op of ops) if (op.quest) await refuseWikiQuestProgress(list, gameMode, op.quest);
      const objectiveIds = new Set(list.quests.flatMap((quest) => [...quest.objectives, ...quest.optionalObjectives]));
      const resolved = ops.map((op, index): ResolvedOp => {
        switch (op.op) {
          case "complete":
          case "uncomplete":
            return { op: op.op, quest: requireQuest(list, op.quest!, faction).id };
          case "tick_objective":
          case "untick_objective":
            if (!objectiveIds.has(op.objective!)) throw new InputError(`ops[${index}]: no quest has objective ${op.objective}. get_quest lists objective ids.`, undefined, NOT_FOUND);
            return { op: op.op, objective: op.objective! };
          case "set_level":
            return { op: "set_level", level: op.level ?? null };
          case "set_faction":
            return { op: "set_faction", faction: op.faction ?? null };
        }
      });
      let applied: Applied = { added: [], removed: [], dependents: [] };
      const written = await writeQuestProgress(durable, userId, gameMode, (current) => {
        // May run twice after a conflict: start over each time.
        applied = { added: [], removed: [], dependents: [] };
        return applyOps(graph, current, resolved, applied);
      });
      const { progress } = written;
      return {
        gameMode,
        changed: written.changed.length > 0,
        ...(applied.added.length ? { added: applied.added.map((id) => ref(graph, id)) } : {}),
        ...(applied.removed.length ? { removed: applied.removed.map((id) => ref(graph, id)) } : {}),
        ...(applied.dependents.length
          ? {
              completedDependents: applied.dependents.map((id) => ref(graph, id)),
              note: "These quests needed one you uncompleted and stay complete; uncomplete them too if the user hasn't done them.",
            }
          : {}),
        level: progress.level,
        faction: progress.faction,
        completedCount: progress.completed.filter((id) => graph.byId.has(id)).length,
        objectivesDoneCount: progress.objectives.length,
      };
    },

    async reset_quest_progress({ gameMode }: ResetQuestProgressArgs) {
      const userId = userOf(context);
      let cleared = { completed: 0, objectives: 0 };
      await writeQuestProgress(env(), userId, gameMode, (current) => {
        cleared = { completed: current.completed.length, objectives: current.objectives.length };
        return emptyProgress();
      });
      return { gameMode, done: true, cleared };
    },
  } satisfies Record<QuestToolName, (args: never, call: { read: Read }) => Promise<object>>;
}

/** Registers the quest tools; their titles and descriptions come from QUEST_TOOL_GROUP in the catalog. */
export function registerQuestTools(server: McpServer, context: ToolContext) {
  const define = toolDefiner(server, context);
  const handlers = questToolHandlers(context);
  const readOnly = { openWorldHint: false } as const;
  const write = { readOnlyHint: false, idempotentHint: true, openWorldHint: false } as const;
  define("list_quests", { inputSchema: listQuestsInput, outputSchema: listQuestsOutput, annotations: readOnly }, handlers.list_quests);
  define("get_quest", { inputSchema: getQuestInput, outputSchema: getQuestOutput, annotations: readOnly }, handlers.get_quest);
  define("get_quest_progress", { inputSchema: getQuestProgressInput, outputSchema: getQuestProgressOutput, annotations: readOnly }, handlers.get_quest_progress);
  define("update_quest_progress", { inputSchema: updateQuestProgressInput, outputSchema: updateQuestProgressOutput, annotations: write }, handlers.update_quest_progress);
  define("reset_quest_progress", { inputSchema: resetQuestProgressInput, outputSchema: resetQuestProgressOutput, annotations: { ...write, destructiveHint: true } }, (args) => handlers.reset_quest_progress(args));
}
