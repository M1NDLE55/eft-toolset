"use client";

import { useEffect, useMemo, useState } from "react";
import { useGameMode } from "@/components/game-mode/context";
import type { GameMode } from "@/components/game-mode/mode";
import type { QuestDetail } from "@/app/lib/quests/types";
import { fetchBriefingQuests } from "@/app/briefing/briefing-quests.functions";
import type { BriefingQuest } from "@/app/briefing/briefing-quests.server";

/** Quests already read this visit, by mode and quest id, so switching quests in and out is instant. */
const cache = new Map<string, BriefingQuest | null>();
const keyOf = (gameMode: GameMode, id: string) => `${gameMode}:${id}`;

interface RaidQuests {
  /** The quests read so far, in the plan's order; quests still loading are missing. */
  quests: BriefingQuest[];
  /** Their details, in the same order. */
  details: QuestDetail[];
  /** Quest ids still loading. */
  loading: string[];
  error: string | null;
  retry: () => void;
}

/**
 * A briefing's quests, for the visitor's game mode: objectives and where they are, the items they
 * take, priced, and their wiki guide and pictures. Read once per quest per visit, in one request for all that
 * aren't in hand yet.
 */
export function useBriefingQuests(ids: readonly string[]): RaidQuests {
  const { gameMode, hydrated } = useGameMode();
  const [, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = ids.join(",");
  const missing = useMemo(() => ids.filter((id) => !cache.has(keyOf(gameMode, id))), [ids, gameMode]);
  const missingKey = missing.join(",");

  useEffect(() => {
    if (!hydrated || !missingKey) return;
    let active = true;
    const wanted = missingKey.split(",");
    fetchBriefingQuests({ data: { ids: wanted } })
      .then((quests) => {
        const found = new Map(quests.map((entry) => [entry.detail.quest.id, entry]));
        for (const id of wanted) cache.set(keyOf(gameMode, id), found.get(id) ?? null);
        if (!active) return;
        setError(null);
        setVersion((value) => value + 1);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Couldn't load the quests.");
      });
    return () => {
      active = false;
    };
  }, [gameMode, hydrated, missingKey, attempt]);

  const quests = key.split(",").flatMap((id) => {
    const entry = id ? cache.get(keyOf(gameMode, id)) : undefined;
    return entry ? [entry] : [];
  });
  return {
    quests,
    details: quests.map((entry) => entry.detail),
    loading: error ? [] : missing,
    error,
    retry: () => {
      setError(null);
      setAttempt((value) => value + 1);
    },
  };
}
