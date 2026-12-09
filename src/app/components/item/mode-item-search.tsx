"use client";

import { useRouter } from "@/app/lib/navigation/hooks";
import { ItemSearch } from "@/app/components/global/search/item-search";
import { itemHref } from "@/app/lib/item-links";
import { useGameMode } from "@/components/game-mode/context";
import type { GameMode } from "@/components/game-mode/mode";
import { MODE_LABEL } from "@/components/game-mode/use-server-mode-sync";

/** Live item search on a mode-specific flea market page; switches the site mode when picking an item if desired. */
export function ModeItemSearch({ mode }: { mode: GameMode }) {
  const router = useRouter();
  const { gameMode, setGameMode } = useGameMode();

  return (
    <ItemSearch
      placeholder={`Search items (${MODE_LABEL[mode]})…`}
      onSelect={(item) => {
        if (gameMode !== mode) setGameMode(mode);
        router.push(itemHref(item));
      }}
      onPrefetch={(item) => router.prefetch(itemHref(item))}
      shortcut
    />
  );
}
