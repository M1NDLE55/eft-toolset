import { userObject, type DurableBindings } from "@/app/lib/durable/access";
import { DomainError } from "@/app/lib/durable/sql";
import { newOperationId } from "@/app/lib/sharing/ids";
import type { Mutation } from "@/app/lib/sharing/types";
import { GAME_MODES, type GameMode } from "@/components/game-mode/mode";
import { progressFromSettings, QUEST_BUCKETS, questBucketKey, questMetaKey, questSettings } from "@/app/lib/account-sync/settings-merge";
import type { QuestProgressSettings } from "./progress-store";
import type { QuestProgress } from "./types";

/**
 * One game mode's quest progress as the account holds it (§6.1), read and written on the server, as
 * the MCP tools do. The browser keeps the same settings (account-sync/settings-merge.ts): ticks spread
 * over `quest-progress:<mode>-<bucket>` keys, the level and faction in `quest-progress:<mode>`.
 */

export interface AccountQuestProgress {
  progress: QuestProgress;
  /** Each of the mode's quest setting keys the account has, live or deleted, with its version. */
  versions: Record<string, number>;
  /** Whether the account holds any quest progress for this mode (a browser has synced it, or a tool wrote it). */
  known: boolean;
}

const emptyProgress = (): QuestProgress => ({ completed: [], objectives: [], level: null, faction: null });

const allModes = (mode: GameMode, progress: QuestProgress) =>
  Object.fromEntries(GAME_MODES.map((entry) => [entry, entry === mode ? progress : emptyProgress()])) as QuestProgressSettings;

/** The mode's quest setting keys and the values that hold this progress, empty buckets included. */
function modeSettings(mode: GameMode, progress: QuestProgress) {
  const keys = modeKeys(mode);
  return new Map([...questSettings(allModes(mode, progress))].filter(([key]) => keys.has(key)));
}

const modeKeys = (mode: GameMode): ReadonlySet<string> =>
  new Set([questMetaKey(mode), ...Array.from({ length: QUEST_BUCKETS }, (_, bucket) => questBucketKey(mode, bucket))]);

export async function readAccountQuestProgress(env: Pick<DurableBindings, "USER">, userId: string, mode: GameMode): Promise<AccountQuestProgress> {
  const keys = modeKeys(mode);
  // The mode's key prefix also matches its buckets; only the mode's own keys count.
  const records = (await userObject(env, userId).settingsWithPrefix(questMetaKey(mode))).filter((record) => keys.has(record.id));
  const values = new Map<string, unknown>();
  const versions: Record<string, number> = {};
  for (const record of records) {
    versions[record.id] = record.version;
    if (!record.deleted) values.set(record.id, record.value);
  }
  return { progress: progressFromSettings(values)[mode], versions, known: values.size > 0 };
}

export interface QuestProgressWrite {
  /** The progress after the change. */
  progress: QuestProgress;
  /** The setting keys that were written; empty when nothing changed. */
  changed: string[];
}

/**
 * Changes one mode's quest progress: reads it, applies `change`, and writes only the settings that
 * differ, each from the version read. If a device changed one of them meanwhile (a conflict), it
 * reads again and applies `change` to that, once; `change` may run twice, so it must start from what
 * it is given. A second conflict or a refusal is thrown as a DomainError.
 */
export async function writeQuestProgress(
  env: Pick<DurableBindings, "USER">,
  userId: string,
  mode: GameMode,
  change: (current: QuestProgress) => QuestProgress
): Promise<QuestProgressWrite> {
  for (let attempt = 0; ; attempt += 1) {
    const current = await readAccountQuestProgress(env, userId, mode);
    const next = change(structuredClone(current.progress));
    const before = modeSettings(mode, current.progress);
    const after = modeSettings(mode, next);
    const changedAt = Date.now();
    const mutations: Mutation[] = [];
    for (const [key, value] of after) {
      if (JSON.stringify(value) === JSON.stringify(before.get(key))) continue;
      mutations.push({ mutationId: newOperationId(), kind: "setting", op: "patch", id: key, baseVersion: current.versions[key] ?? 0, patch: { value, changedAt } });
    }
    if (mutations.length === 0) return { progress: next, changed: [] };
    const outcome = await userObject(env, userId).applyMutations(mutations, "mcp");
    if (!outcome.ok) throw new DomainError(outcome.error.code, outcome.error.message, outcome.error.details);
    const rejected = outcome.value.find((result) => result.status === "rejected");
    if (rejected?.status === "rejected") throw new DomainError(rejected.code === "gone" ? "not_found" : rejected.code, rejected.message, rejected.details);
    const conflicts = outcome.value.filter((result) => result.status === "conflict");
    if (conflicts.length === 0) return { progress: next, changed: mutations.map((mutation) => mutation.id) };
    if (attempt >= 1) {
      throw new DomainError("conflict", "Quest progress changed on another device while saving. Read it again (get_quest_progress) and retry.", {
        fields: conflicts.flatMap((result) => (result.status === "conflict" ? result.fields : [])),
      });
    }
  }
}
