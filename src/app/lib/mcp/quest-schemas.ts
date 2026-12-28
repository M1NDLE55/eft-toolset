import { z } from "zod";
import { GAME_MODES } from "@/components/game-mode/mode";
import { FACTIONS } from "@/app/lib/quests/types";
import { gameModeSchema, offsetSchema } from "./schemas";

// progress-store.ts's MAX_PLAYER_LEVEL; that module is for the browser (it imports React).
const MAX_PLAYER_LEVEL = 100;

// The quest tools' input shapes and output schemas, kept apart from quest-tools.ts. Their catalog
// entries are in quest-catalog.ts, which has no zod so the browser's /mcp page can list them.

export { QUEST_TOOL_GROUP, type QuestToolName } from "./quest-catalog";

const questReference = z.string().min(1).max(300);

export const listQuestsInput = {
  gameMode: gameModeSchema,
  query: z.string().min(1).max(200).optional(),
  trader: z.string().min(1).max(40).optional(),
  map: z.string().min(1).max(60).optional().describe("Map name or key."),
  kappa: z.boolean().optional().describe("Only quests Kappa needs."),
  state: z.enum(["available", "locked", "completed", "failed"]).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: offsetSchema,
};

export const getQuestInput = {
  quest: questReference.describe("Quest id, slug, name, or page URL."),
  gameMode: gameModeSchema,
};

export const getQuestProgressInput = {
  gameMode: gameModeSchema,
  includeItemsNeeded: z.boolean().default(false),
};

export const QUEST_OPS = ["complete", "uncomplete", "tick_objective", "untick_objective", "set_level", "set_faction"] as const;

/** Which field each op needs; one flat object publishes far smaller than a union. */
const OP_NEEDS: Record<(typeof QUEST_OPS)[number], "quest" | "objective" | "level" | "faction"> = {
  complete: "quest",
  uncomplete: "quest",
  tick_objective: "objective",
  untick_objective: "objective",
  set_level: "level",
  set_faction: "faction",
};

export const questOpSchema = z
  .object({
    op: z.enum(QUEST_OPS),
    quest: questReference.optional(),
    objective: z.string().min(1).max(64).optional(),
    level: z.number().int().min(1).max(MAX_PLAYER_LEVEL).nullable().optional().describe("null: don't check levels."),
    faction: z.enum(FACTIONS).nullable().optional(),
  })
  .superRefine((op, context) => {
    if (op[OP_NEEDS[op.op]] === undefined) context.addIssue({ code: "custom", message: `${op.op} needs ${OP_NEEDS[op.op]}.` });
  });

export const updateQuestProgressInput = {
  ops: z.array(questOpSchema).min(1).max(50),
  gameMode: gameModeSchema,
};

export const resetQuestProgressInput = {
  // No default: clearing the wrong mode's progress can't be undone.
  gameMode: z.enum(GAME_MODES),
  confirm: z.literal(true),
};

// Output schemas: open objects, as in output-schemas.ts; tools/list publishes only the top level.
const object = z.looseObject;
const text = z.string();
const num = z.number();
const bool = z.boolean();
const list = <T extends z.ZodType>(entry: T) => z.array(entry);
const gameMode = z.enum(GAME_MODES);
const state = z.enum(["available", "locked", "completed", "failed"]);
const questRef = object({ id: text, name: text });
const dataFields = { dataAsOf: text.optional(), dataNotice: text.optional() };

export const listQuestsOutput = object({
  gameMode,
  total: num,
  nextOffset: num.nullable(),
  progressKnown: bool.optional(),
  quests: list(object({ id: text, name: text, trader: text.nullable(), minLevel: num, maps: list(text), kappa: bool, url: text.nullable(), state: state.optional() })),
  wikiQuests: list(object({ name: text, trader: text.nullable(), maps: list(text), url: text, wikiLink: text })).optional(),
  ...dataFields,
});

export const getQuestOutput = object({
  gameMode,
  id: text.nullable(),
  name: text,
  url: text.nullable(),
  trader: text.nullable(),
  minLevel: num.nullable(),
  objectives: list(object({ id: text.optional(), description: text.optional(), done: bool.optional() })),
  neededItems: list(object({ name: text, count: num, foundInRaid: bool })),
  state: state.optional(),
  ...dataFields,
});

export const getQuestProgressOutput = object({
  gameMode,
  progressKnown: bool,
  level: num.nullable(),
  faction: text.nullable(),
  completedCount: num,
  objectivesDoneCount: num,
  counts: object({ available: num, locked: num, completed: num, failed: num }),
  kappa: object({ completed: num, total: num }),
  availableQuests: list(object({ id: text, name: text, trader: text.nullable() })),
  itemsNeeded: list(object({ id: text, name: text, foundInRaid: num, other: num })).optional(),
  ...dataFields,
});

export const updateQuestProgressOutput = object({
  gameMode,
  changed: bool,
  added: list(questRef).optional().describe("Quests completed, prerequisites included."),
  removed: list(questRef).optional(),
  completedDependents: list(questRef).optional().describe("Still complete, but they needed a quest you uncompleted."),
  level: num.nullable(),
  faction: text.nullable(),
  completedCount: num,
  objectivesDoneCount: num,
  ...dataFields,
});

export const resetQuestProgressOutput = object({
  gameMode,
  done: bool,
  cleared: object({ completed: num, objectives: num }),
});
