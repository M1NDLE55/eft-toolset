import { getQuestList } from "@/app/lib/api/tarkov-server";
import type { QuestDetail } from "@/app/lib/quests/types";
import type { GameMode } from "@/components/game-mode/mode";
import { MAX_RAID_QUESTS } from "@/app/lib/maps/plan-kind";
import { loadQuestDetail } from "@/app/quests/load";
import { loadQuestExtras } from "@/app/quests/quests.server";
import type { QuestWiki } from "@/app/lib/wiki/quest-wiki";

const QUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The quest ids a request may ask for: well-formed, unique, at most a briefing's worth. */
export function briefingQuestIdsInput(input: unknown): string[] {
  const ids = Array.isArray(input) ? input : [];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && QUEST_ID.test(id)))].slice(0, MAX_RAID_QUESTS);
}

/** A quest in a briefing: its details, and what its quest page shows besides (wiki, Gunsmith build). */
export interface BriefingQuest {
  detail: QuestDetail;
  wiki: QuestWiki | null;
  buildPage: string | null;
}

/**
 * A briefing's quests, in the order asked, with everything the quest page shows: objectives with
 * their map locations, priced items, and the wiki's guide and pictures. A quest this mode doesn't
 * have, or without a page, is left out.
 */
export async function loadBriefingQuests(gameMode: GameMode, ids: string[]): Promise<BriefingQuest[]> {
  if (ids.length === 0) return [];
  const list = await getQuestList(gameMode);
  const slugs = new Map(list.quests.map((quest) => [quest.id, quest.slug]));
  const quests = await Promise.all(
    ids.map(async (id): Promise<BriefingQuest | null> => {
      const slug = slugs.get(id);
      if (!slug) return null;
      const detail = (await loadQuestDetail(gameMode, slug))?.detail;
      return detail ? { detail, ...(await loadQuestExtras(detail)) } : null;
    })
  );
  return quests.filter((quest): quest is BriefingQuest => quest !== null);
}
