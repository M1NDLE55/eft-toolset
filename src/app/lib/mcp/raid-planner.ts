import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { getQuestList, TarkovUpstreamError } from "@/app/lib/api/tarkov-server";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { getFloorStack } from "@/app/lib/maps/floors";
import { getLayerGroups } from "@/app/lib/maps/layer-options";
import { describePlanProblem } from "@/app/lib/maps/plan-validation";
import { formatDistance, routeLength } from "@/app/lib/maps/route-distance";
import {
  colorName,
  COLOR_NAMES,
  decodePlanLink,
  isInArea,
  matchColor,
  matchPlace,
  nearestPlace,
  PLACE_HELP,
  type PlaceMatch,
  placesOf,
  planArea,
  resolveMap,
  type Place,
} from "@/app/lib/maps/resolve";
import { floorAt } from "@/app/lib/maps/floors";
import { encodePlanSharePayload, slugifyPlanName } from "@/app/lib/maps/share";
import { MAX_SHARE_LINK_LENGTH } from "@/app/lib/share-codec";
import {
  MAX_LAYERS,
  MAX_NOTE_TITLE_LENGTH,
  MAX_PLAN_NAME_LENGTH,
  PLAN_EDIT_LIMITS,
} from "@/app/lib/maps/limits";
import { PLAN_COLORS, type GamePoint, type RaidPlan } from "@/app/lib/maps/types";
import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { createId } from "@/app/lib/id";
import { findLandmark, landmarkNames, landmarkPlaces } from "@/app/lib/glossary/glossary";
import type { MapConfig } from "@/app/lib/maps/types";
import { betweenItems, InputError, round, type GameMode, type Read, type ToolContext } from "./context";
import { env as accountEnv, parseLink, userOf } from "./account-access";
import { planObject } from "@/app/lib/durable/access";
import { DomainError } from "@/app/lib/durable/sql";
import { contentOf } from "@/app/lib/sharing/plan-doc";
import type { PlanContent } from "@/app/lib/sharing/plan-content";
import { openShare } from "@/app/lib/sharing/server/link-routes";
import { createAccountPlan } from "@/app/lib/sharing/server/plan-service";
import { createRaidPlanOutput, getMapDetailsOutput, listMapsOutput, readRaidPlanOutput } from "./output-schemas";
import { toolDefiner } from "./define-tool";
import { gameModeSchema, offsetSchema } from "./schemas";
import { loadMapDetails } from "./sources";
import { describeMap, SECTIONS, DEFAULT_SECTIONS, MAX_LISTED_ROWS, SPAWN_KINDS } from "./map-projection";
import {
  accountPlanPath,
  documentKind,
  isRaidLayer,
  mapLayers,
  MAX_RAID_QUESTS,
  RAID_PLAN_LAYER,
  raidQuestIds,
  withRaidQuests,
  type DocumentKind,
} from "@/app/lib/maps/plan-kind";
import { normalizeText } from "@/app/lib/search/normalize-text";

// One object with optional fields, rather than a union, publishes the point once per use. It
// accepts what the union {x, z} | {place} did: coordinates win when both are given, and a
// field of the wrong type is ignored when the other form is complete.
const pointSchema = z
  .object({
    x: z.number().optional().catch(undefined),
    z: z.number().optional().catch(undefined),
    place: z.string().min(1).max(200).optional().catch(undefined),
  })
  .describe("Game coordinates {x, z} in metres, or {place} named as in get_map_details.")
  .transform((point, context): { x: number; z: number } | { place: string } => {
    if (point.x !== undefined && point.z !== undefined) return { x: point.x, z: point.z };
    if (point.place !== undefined) return { place: point.place };
    context.addIssue({ code: "custom", message: 'A point is {"x": ..., "z": ...} in game metres, or {"place": ...}.' });
    return z.NEVER;
  });
type PointInput = z.output<typeof pointSchema>;

type ResolvedPlace = {
  input: string;
  resolved: string;
  match: "exact" | "partial" | "typo";
  approximate?: boolean;
  level: string | null;
  note?: string;
  alsoNamed?: string[];
};

function defaultPlanName(mapName: string, route: PointInput[], resolvedPlaces: ResolvedPlace[]) {
  const nameOf = (entry: PointInput | undefined) => {
    if (!entry || !("place" in entry)) return null;
    const resolved = resolvedPlaces.find((item) => item.input === entry.place)?.resolved;
    return resolved ? resolved.replace(/ \([^)]*\)$/, "") : null;
  };
  const from = nameOf(route[0]);
  const to = route.length > 1 ? nameOf(route[route.length - 1]) : null;
  const name = from && to ? `${mapName}: ${from} to ${to}` : `${mapName} raid plan`;
  return name.slice(0, MAX_PLAN_NAME_LENGTH);
}

const placesAndLandmarks = new WeakMap<MapDetails, Place[]>();

function withLandmarks(details: MapDetails, config: MapConfig) {
  let places = placesAndLandmarks.get(details);
  if (!places) {
    places = [...placesOf(details), ...landmarkNames(config.key)];
    placesAndLandmarks.set(details, places);
  }
  return places;
}

/** Problems listed in one error; the rest are counted. */
const MAX_LISTED_PROBLEMS = 20;
/** Place names per call that get typo matching and suggestions when they match nothing exactly. */
const PLACE_TYPO_BUDGET = 20;
/** Points resolved between yields to other requests. */
const POINTS_PER_TURN = 500;

/**
 * Turns points given as coordinates or place names into game coordinates for one map, collecting
 * every problem (so one reply can fix them all), what each name resolved to, and warnings for
 * approximate matches. Shared by create_raid_plan and edit_raid_plan.
 */
export function createPlaceResolver(config: MapConfig, details: MapDetails | null, warnings: string[]) {
  const places = details ? placesOf(details) : [];
  const area = planArea(config, details);
  const problems: string[] = [];
  const state = { placeProblem: false, typosSkipped: false };
  const resolvedPlaces: ResolvedPlace[] = [];
  const resolved = new Map<string, GamePoint | null>();
  let typoBudget = PLACE_TYPO_BUDGET;
  const toPoint = (entry: PointInput, where: string): GamePoint => {
    if (!("place" in entry)) {
      if (!isInArea(area, entry)) {
        problems.push(
          `${where}: x ${entry.x}, z ${entry.z} is outside ${config.name} (x ${area.minX} to ${area.maxX}, z ${area.minZ} to ${area.maxZ}).`
        );
      }
      return { x: entry.x, z: entry.z };
    }
    const known = resolved.get(entry.place);
    if (known !== undefined) return known ?? { x: 0, z: 0 };
    let result: PlaceMatch = matchPlace(places, entry.place, { typos: false });
    if ("error" in result || result.match !== "exact") {
      const landmark = details ? findLandmark(config.key, entry.place) : null;
      if (landmark) {
        result = { place: landmark, match: "exact", others: [] };
      } else {
        result = matchPlace(details ? withLandmarks(details, config) : places, entry.place, { typos: typoBudget > 0 });
        if ("error" in result || result.match === "typo") typoBudget -= 1;
      }
    }
    if ("error" in result) {
      if (typoBudget < 0) state.typosSkipped = true;
      problems.push(`${where}: ${result.error}`);
      state.placeProblem = true;
      resolved.set(entry.place, null);
      return { x: 0, z: 0 };
    }
    const { place } = result;
    const approximate = result.match !== "exact" || Boolean(place.derived);
    resolvedPlaces.push({
      input: entry.place,
      resolved: `${place.name} (${place.kind})`,
      match: result.match,
      ...(approximate ? { approximate } : {}),
      level: typeof place.position.y === "number" ? floorAt(config, place.position).name : null,
      ...(place.derived ? { note: `Approximate position: ${place.derived}.` } : {}),
      ...(result.others.length ? { alsoNamed: result.others.slice(0, 3).map((other) => `${other.name} (${other.kind})`) } : {}),
    });
    if (approximate) {
      warnings.push(
        `"${entry.place}" was placed at ${place.name} (${place.kind})${
          place.derived ? `, the ${place.derived}` : `, a ${result.match} match`
        }. Describe it by that name, or give coordinates.`
      );
    }
    const point = { x: round(place.position.x, 1)!, z: round(place.position.z, 1)! };
    resolved.set(entry.place, point);
    return point;
  };
  const colorOf = (value: string | undefined, fallback: (typeof PLAN_COLORS)[number]) => {
    const { color, warning } = matchColor(value, fallback);
    if (warning && !warnings.includes(warning)) warnings.push(warning);
    return color;
  };
  return { toPoint, colorOf, resolvedPlaces, problems, state, places };
}

export { pointSchema, type PointInput, type ResolvedPlace };

// Raid Briefings: a plan with the raid:plan marker and quest:<id> layers (plan-kind.ts).

/** A quest in a Raid Briefing as the tools describe it; name and trader are null for a quest this mode doesn't have. */
export type RaidQuest = {
  id: string;
  name: string | null;
  trader: string | null;
};

export const raidQuestsInputSchema = z
  .array(z.string().min(1).max(200))
  .max(MAX_RAID_QUESTS)
  .describe("Quest names or ids; makes a Raid Briefing.");

type QuestRow = { id: string; name: string; slug: string | null; trader: string | null };

async function loadQuests(read: Read, gameMode: GameMode): Promise<QuestRow[]> {
  const list = await read(() => getQuestList(gameMode));
  return list.quests.map((quest) => ({ id: quest.id, name: quest.name, slug: quest.slug, trader: quest.trader }));
}

function questKey(value: string) {
  return normalizeText(value).replace(/['’]/g, "").replace(/\s+/g, " ").trim();
}

/** The one quest a name, slug, or id means; ambiguous and unknown names are problems, with candidates. */
function matchQuest(quests: QuestRow[], input: string): QuestRow | string {
  const trimmed = input.trim();
  const byId = quests.find((quest) => quest.id === trimmed || quest.slug === trimmed);
  if (byId) return byId;
  const needle = questKey(trimmed);
  const exact = quests.filter((quest) => questKey(quest.name) === needle);
  if (exact.length === 1) return exact[0];
  const partial = exact.length ? exact : quests.filter((quest) => questKey(quest.name).includes(needle));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    const listed = partial.slice(0, 5).map((quest) => `${quest.name}${quest.trader ? ` (${quest.trader}, id ${quest.id})` : ` (id ${quest.id})`}`);
    return `"${input}" matches several quests: ${listed.join("; ")}${partial.length > 5 ? `; and ${partial.length - 5} more` : ""}. Give the id.`;
  }
  return `No quest matches "${input}".`;
}

/** A matcher for quest names, slugs, and ids in one game mode: a quest, or why none was picked. */
export async function createQuestMatcher(read: Read, gameMode: GameMode) {
  const quests = await loadQuests(read, gameMode);
  return (input: string): RaidQuest | { problem: string } => {
    const match = matchQuest(quests, input);
    return typeof match === "string" ? { problem: match } : { id: match.id, name: match.name, trader: match.trader };
  };
}

/**
 * Resolves quest names, slugs, and ids for a Raid Briefing: unique, in the order given. Every
 * problem is reported at once; nothing is resolved when there are any.
 */
export async function resolveRaidQuests(read: Read, gameMode: GameMode, inputs: readonly string[], where = "quests"): Promise<RaidQuest[]> {
  if (inputs.length === 0) return [];
  const match = await createQuestMatcher(read, gameMode);
  const problems: string[] = [];
  const found: RaidQuest[] = [];
  inputs.forEach((input, index) => {
    const quest = match(input);
    if ("problem" in quest) problems.push(`${where}[${index}]: ${quest.problem}`);
    else if (!found.some((entry) => entry.id === quest.id)) found.push(quest);
  });
  if (problems.length) throw new InputError(`Fix ${problems.length === 1 ? "this quest" : "these quests"}:\n- ${problems.join("\n- ")}`);
  return found;
}

/** Names and traders for a plan's quest ids; without quest data (or for an id this mode lacks) they are null. */
export async function describeRaidQuests(read: Read, gameMode: GameMode, ids: readonly string[]): Promise<RaidQuest[]> {
  if (ids.length === 0) return [];
  let quests: QuestRow[] = [];
  try {
    quests = await loadQuests(read, gameMode);
  } catch (error) {
    if (!(error instanceof TarkovUpstreamError || error instanceof InputError)) throw error;
  }
  const byId = new Map(quests.map((quest) => [quest.id, quest]));
  return ids.map((id) => {
    const quest = byId.get(id);
    return { id, name: quest?.name ?? null, trader: quest?.trader ?? null };
  });
}

/** What every plan-reading tool says about a document's kind: sketch or raid, its quests, and the layers the map draws. */
export async function briefingSummary(read: Read, gameMode: GameMode, plan: { enabledLayers: readonly string[] }): Promise<{ kind: DocumentKind; quests: RaidQuest[]; layers: string[] }> {
  return {
    kind: documentKind(plan),
    quests: await describeRaidQuests(read, gameMode, raidQuestIds(plan)),
    layers: mapLayers(plan.enabledLayers),
  };
}

/**
 * The plan behind any link read_raid_plan takes: a share link (the plan is in it), an /s/ view or
 * copy link, or an account plan the user is a member of (with its ids, rev, and members).
 */
async function readablePlan(context: ToolContext, link: string) {
  const trimmed = link.trim();
  const accountLink = /\/s\/[1-9A-Za-z][A-Za-z0-9_-]{20}|\/(?:raid-planner|maps|briefing)\/p\/|^[A-Za-z0-9_-]{22}$/.test(trimmed);
  if (!accountLink) return { plan: await decodePlanLink(link), account: null };
  const parsed = parseLink(trimmed);
  if (parsed.kind === "share") {
    const shared = await openShare(accountEnv(), parsed.code, context.userId ?? null);
    if (shared.targetType !== "plan") throw new InputError("That link is to something other than a raid plan.");
    return { plan: shared.snapshot as PlanContent, account: null };
  }
  if (parsed.kind !== "plan") throw new InputError("That isn't a raid plan link.");
  const snapshot = await planObject(accountEnv(), parsed.planId).snapshot(userOf(context));
  if (!snapshot.ok) throw new DomainError(snapshot.error.code, snapshot.error.message, snapshot.error.details);
  const { doc } = snapshot.value;
  return {
    plan: contentOf(doc),
    account: {
      planId: parsed.planId,
      rev: snapshot.value.rev,
      role: snapshot.value.role,
      allowCopy: snapshot.value.allowCopy,
      members: (snapshot.value.members ?? []).map((member) => ({ key: member.key, name: member.displayName, role: member.role, you: member.you })),
      // Note text is compare-and-set: edit_raid_plan's expectRev is this.
      textRevs: Object.fromEntries(Object.values(doc.notes).map((note) => [note.id, Math.max(note.titleRev, note.bodyRev)])),
    },
  };
}

export function registerRaidPlannerTools(server: McpServer, context: ToolContext) {
  const define = toolDefiner(server, context);
  define(
    "list_maps",
    { inputSchema: {}, outputSchema: listMapsOutput, annotations: { openWorldHint: false } },
    async () => ({
      maps: mapConfigs.map((config) => ({
        key: config.key,
        name: config.name,
        levels: getFloorStack(config).map((floor) => floor.name),
        url: `${context.origin}/maps/${config.key}`,
      })),
    })
  );

  define(
    "get_map_details",
    {
      outputSchema: getMapDetailsOutput,
      inputSchema: {
        map: z.string().min(1).max(80).describe('Map key or name, for example "customs" or "Streets of Tarkov".'),
        sections: z
          .array(z.enum(SECTIONS))
          .optional()
          .describe(
            `Default: ${DEFAULT_SECTIONS.join(", ")}. spawnZones (spawn points grouped, with counts) come back unless spawns are listed. spawns, locks, and lootContainers share ${MAX_LISTED_ROWS} rows per call; filter or page them.`
          ),
        spawnKinds: z.array(z.enum(SPAWN_KINDS)).max(5).optional().describe("Only list spawn points of these kinds."),
        lockKeys: z
          .array(z.string().max(120))
          .max(20)
          .optional()
          .describe('Only list locks whose key name contains one of these, for example "dorm".'),
        lootContainerTypes: z
          .array(z.string().max(120))
          .max(20)
          .optional()
          .describe('Only list loot containers whose type name contains one of these, for example "safe" or "jacket".'),
        spawnOffset: offsetSchema.describe("Use nextSpawnOffset."),
        lockOffset: offsetSchema.describe("Use nextLockOffset."),
        lootOffset: offsetSchema.describe("Use nextLootOffset."),
        boss: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe("Only this boss; if absent, see bossElsewhere."),
        gameMode: gameModeSchema,
      },
    },
    async (query, { read, noteSubject }) => {
      noteSubject({ kind: "map", id: resolveMap(query.map).key });
      return describeMap(context, read, query);
    }
  );

  define(
    "create_raid_plan",
    {
      // Each call mints new ids and timestamps.
      annotations: { idempotentHint: false },
      outputSchema: createRaidPlanOutput,
      inputSchema: {
        map: z.string().min(1).max(80).describe("Map key or name."),
        name: z.string().max(MAX_PLAN_NAME_LENGTH).optional().describe("Default: the first and last named places."),
        route: z.array(pointSchema).max(PLAN_EDIT_LIMITS.routePoints).default([]).describe("Waypoints in order."),
        drawings: z
          .array(
            z.object({
              kind: z.enum(["pen", "arrow"]),
              color: z.string().max(20).optional().describe(`${Object.keys(COLOR_NAMES).join(", ")}. Default red.`),
              points: z.array(pointSchema).min(2).max(PLAN_EDIT_LIMITS.pointsPerDrawing),
            })
          )
          .max(PLAN_EDIT_LIMITS.drawings)
          .default([]),
        notes: z
          .array(
            z.object({
              at: pointSchema,
              title: z.string().max(MAX_NOTE_TITLE_LENGTH),
              body: z.string().max(PLAN_EDIT_LIMITS.noteBodyLength).default(""),
              color: z.string().max(20).optional().describe("Default tan."),
              mapText: z.boolean().optional(),
            })
          )
          .max(PLAN_EDIT_LIMITS.notes)
          .default([]),
        layers: z
          .array(z.string().max(120))
          .max(MAX_LAYERS)
          .optional()
          .describe('Layer ids from get_map_details, such as "extracts:pmc" or "spawns:boss". Default: PMC and shared extracts and transits.'),
        quests: raidQuestsInputSchema.optional(),
        save: z.boolean().default(false).describe("Also save it to the signed-in user's account as a live plan."),
        gameMode: gameModeSchema,
      },
    },
    async ({ map, name, route, drawings, notes, layers, quests, save, gameMode }, { read, noteSubject }) => {
      const config = resolveMap(map);
      noteSubject({ kind: "map", id: config.key });
      // Checked before any names are resolved, so an oversized plan costs nothing to refuse.
      const drawingPoints = drawings.reduce((total, drawing) => total + drawing.points.length, 0);
      if (drawingPoints > PLAN_EDIT_LIMITS.drawingPoints) {
        throw new InputError(
          `The plan has ${drawingPoints} drawing points; the limit is ${PLAN_EDIT_LIMITS.drawingPoints}. Simplify the drawings.`
        );
      }
      // Raid Briefing markers given as layers (raid:plan, quest:<id>) are kept, not checked against the map.
      const markerLayers = (layers ?? []).filter(isRaidLayer);
      const questInputs = [...raidQuestIds({ enabledLayers: markerLayers }), ...(quests ?? [])];
      const raidQuests = await resolveRaidQuests(read, gameMode, questInputs);
      if (raidQuests.length > MAX_RAID_QUESTS) {
        throw new InputError(`A Raid Briefing holds at most ${MAX_RAID_QUESTS} quests; ${raidQuests.length} were given.`);
      }
      // layers: ["raid:plan"] makes a Raid Briefing without quests.
      const isBriefing = markerLayers.includes(RAID_PLAN_LAYER) || raidQuests.length > 0;
      const needsPlaces = [...route, ...drawings.flatMap((d) => d.points), ...notes.map((n) => n.at)].some(
        (entry) => "place" in entry
      );
      const warnings: string[] = [];
      let details: MapDetails | null = null;
      try {
        details = await loadMapDetails(read, gameMode, config);
      } catch (error) {
        // Coordinates alone still make a plan; only the layer check is skipped.
        if (needsPlaces || !(error instanceof TarkovUpstreamError || error instanceof InputError)) throw error;
        warnings.push("Map data is unavailable, so layer ids were not checked.");
      }
      const { toPoint, colorOf, resolvedPlaces, problems, state } = createPlaceResolver(config, details, warnings);
      const available = details ? new Set(getLayerGroups(details).flatMap((group) => group.options.map((option) => option.id))) : null;
      const enabledLayers = layers
        ? mapLayers(layers)
        : ["extracts:pmc", "extracts:shared", "transits"].filter((id) => !available || available.has(id));
      const unknownLayers = available ? enabledLayers.filter((id) => !available.has(id)) : [];
      const now = Date.now();
      // Resolving thousands of points is synchronous work, so other requests get turns between batches.
      let pointsResolved = 0;
      const resolvePoint = async (entry: PointInput, where: string) => {
        if (++pointsResolved % POINTS_PER_TURN === 0) await betweenItems(context.signal);
        return toPoint(entry, where);
      };
      const planRoute = [];
      for (const [index, entry] of route.entries()) {
        planRoute.push({ id: createId(), position: await resolvePoint(entry, `route[${index}]`) });
      }
      const planDrawings = [];
      for (const [index, drawing] of drawings.entries()) {
        const points: GamePoint[] = [];
        for (const [pointIndex, point] of drawing.points.entries()) {
          points.push(await resolvePoint(point, `drawings[${index}].points[${pointIndex}]`));
        }
        planDrawings.push({ id: createId(), kind: drawing.kind, color: colorOf(drawing.color, PLAN_COLORS[3]), points });
      }
      const planNotes = [];
      for (const [index, note] of notes.entries()) {
        planNotes.push({
          id: createId(),
          position: await resolvePoint(note.at, `notes[${index}].at`),
          title: note.title,
          body: note.mapText ? "" : note.body,
          color: colorOf(note.color, PLAN_COLORS[0]),
          ...(note.mapText ? { style: "text" as const } : {}),
        });
      }
      if (problems.length > 0) {
        const listed = problems.slice(0, MAX_LISTED_PROBLEMS);
        const more = problems.length - listed.length;
        throw new InputError(
          `The plan was not created. Fix ${problems.length === 1 ? "this" : `these ${problems.length} problems`}:\n- ${listed.join("\n- ")}${
            more > 0 ? `\n- and ${more} more.` : ""
          }${state.typosSkipped ? `\nClose spellings are only suggested for the first ${PLACE_TYPO_BUDGET} unknown names.` : ""}${
            state.placeProblem ? `\n${PLACE_HELP}` : ""
          }`
        );
      }
      const drawn: RaidPlan = {
        id: createId(),
        name: name?.trim() || defaultPlanName(config.name, route, resolvedPlaces),
        mapKey: config.key,
        createdAt: now,
        updatedAt: now,
        enabledLayers: Array.from(new Set(enabledLayers.filter((id) => !unknownLayers.includes(id)))),
        route: planRoute,
        drawings: planDrawings,
        notes: planNotes,
      };
      const plan = isBriefing ? withRaidQuests(drawn, raidQuests.map((quest) => quest.id)) : drawn;
      const problem = describePlanProblem(plan);
      if (problem) throw new InputError(`The plan ${problem}.`);
      let payload: string;
      try {
        payload = await encodePlanSharePayload(plan);
      } catch (error) {
        throw new InputError(error instanceof Error ? error.message : "The plan could not be shared.");
      }
      if (unknownLayers.length) {
        const listed = unknownLayers.slice(0, MAX_LISTED_PROBLEMS).join(", ");
        const more = unknownLayers.length - MAX_LISTED_PROBLEMS;
        warnings.push(`Left out layer ids this map does not have: ${listed}${more > 0 ? `, and ${more} more` : ""}.`);
      }
      const distance = routeLength(plan.route);
      let saved: { planId: string; planUrl: string } | null = null;
      if (save) {
        // The account's caps are tighter than a share link's (§9.3); its limits and hourly rate apply.
        const created = await createAccountPlan(accountEnv(), userOf(context), plan, { kind: "create" });
        saved = { planId: created.planId, planUrl: `${context.origin}${accountPlanPath(created.planId, plan)}` };
      }
      return {
        ...(saved ?? {}),
        shareLink: `${context.origin}/maps/share/${slugifyPlanName(plan.name)}#p=${payload}`,
        map: config.name,
        name: plan.name,
        waypoints: plan.route.length,
        routeDistanceMeters: Math.round(distance),
        routeDistance: formatDistance(distance),
        drawings: plan.drawings.length,
        notes: plan.notes.length,
        kind: documentKind(plan),
        quests: raidQuests,
        layers: mapLayers(plan.enabledLayers),
        ...(resolvedPlaces.length ? { resolvedPlaces } : {}),
        ...(warnings.length ? { warnings } : {}),
      };
    }
  );

  define(
    "read_raid_plan",
    {
      outputSchema: readRaidPlanOutput,
      inputSchema: {
        link: z.string().min(1).max(MAX_SHARE_LINK_LENGTH).describe("A share link or its payload, an /s/ link, or an account plan's id or URL."),
        gameMode: gameModeSchema,
      },
    },
    async ({ link, gameMode }, { read, noteSubject }) => {
      const source = await readablePlan(context, link);
      const plan = source.plan;
      const account = source.account;
      noteSubject({ kind: "map", id: plan.mapKey });
      const config = mapConfigs.find((candidate) => candidate.key === plan.mapKey);
      let details: MapDetails | null = null;
      if (config) {
        try {
          details = await loadMapDetails(read, gameMode, config);
        } catch (error) {
          // Without map data the plan is still readable, just without nearby place names.
          if (!(error instanceof TarkovUpstreamError || error instanceof InputError)) throw error;
        }
      }
      const places: Place[] = details && config ? [...placesOf(details), ...landmarkPlaces(config.key)] : [];
      const near = (point: GamePoint) => nearestPlace(places, point, config);
      const area = config ? planArea(config, details) : null;
      const points = [
        ...plan.route.map((waypoint) => waypoint.position),
        ...plan.drawings.flatMap((drawing) => drawing.points),
        ...plan.notes.map((note) => note.position),
      ];
      const offMap = area ? points.filter((point) => !isInArea(area, point)).length : 0;
      const warnings = [
        ...(config ? [] : [`This app has no map "${plan.mapKey}".`]),
        ...(offMap ? [`${offMap} point${offMap === 1 ? " is" : "s are"} outside the map.`] : []),
      ];
      const distance = routeLength(plan.route);
      const briefing = await briefingSummary(read, gameMode, plan);
      return {
        name: plan.name,
        kind: briefing.kind,
        quests: briefing.quests,
        map: config ? { key: config.key, name: config.name } : { key: plan.mapKey, name: "Unknown map" },
        routeDistanceMeters: Math.round(distance),
        routeDistance: formatDistance(distance),
        ...(account
          ? { planId: account.planId, url: `${context.origin}${accountPlanPath(account.planId, plan)}`, rev: account.rev, role: account.role, allowCopy: account.allowCopy, members: account.members }
          : {}),
        route: plan.route.map((waypoint, index) => ({
          ...(account ? { id: waypoint.id } : {}),
          step: index + 1,
          x: waypoint.position.x,
          z: waypoint.position.z,
          near: near(waypoint.position),
        })),
        drawings: plan.drawings.map((drawing) => ({
          ...(account ? { id: drawing.id } : {}),
          kind: drawing.kind,
          color: colorName(drawing.color),
          points: drawing.points.length,
          from: near(drawing.points[0]),
          to: near(drawing.points[drawing.points.length - 1]),
        })),
        notes: plan.notes.map((note) => ({
          ...(account ? { id: note.id, textRev: account.textRevs[note.id] ?? 0 } : {}),
          title: note.title,
          body: note.body,
          x: note.position.x,
          z: note.position.z,
          near: near(note.position),
        })),
        layers: briefing.layers,
        ...(warnings.length ? { warnings } : {}),
      };
    }
  );
}
