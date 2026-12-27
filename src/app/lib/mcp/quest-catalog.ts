// The quest tools' catalog entries. Plain data with no zod: catalog.ts lists them and the /mcp page
// imports catalog.ts in the browser. Kept apart from quest-tools.ts, which imports the catalog.

export const QUEST_TOOL_GROUP = {
  tool: "Quests",
  href: "/quests",
  tools: [
    {
      name: "list_quests",
      title: "List quests",
      summary: "Find quests by name, trader, map, or Kappa, with your progress when signed in.",
      description:
        "Lists quests in play order, filtered by query (quest, trader or needed item name), trader, map, kappa, or state (signed in). Signed in, each has state: available, locked, completed or failed. wikiQuests: only the wiki has these yet, not in total. Use get_quest for objectives.",
    },
    {
      name: "get_quest",
      title: "Get quest",
      summary: "A quest's objectives, map locations, needed items, keys, rewards, and chain.",
      description:
        "One quest by id, slug, name or page URL: objectives (ids, maps, items, keys, locations in game metres), needed items with found-in-raid counts, keys, rewards, prerequisites and unlocks. Signed in, adds state and each objective's done. Wiki-only quests have no ids.",
    },
    {
      name: "get_quest_progress",
      signIn: true,
      title: "Quest progress",
      summary: "Your level, faction, completed quests, and what is available now.",
      description:
        "The user's quest progress in a game mode, as the site's quest pages keep it: level, faction, counts by state, Kappa progress, quests available now, and with includeItemsNeeded the items still needed for open quests. progressKnown is false when nothing was saved yet.",
    },
    {
      name: "update_quest_progress",
      signIn: true,
      title: "Update quest progress",
      summary: "Complete quests, tick objectives, or set level and faction.",
      description:
        "Changes the user's quest progress in one batch of ops: complete (also completes its prerequisites, listed in added), uncomplete (completedDependents stay complete), tick_objective, untick_objective (objective ids from get_quest), set_level, set_faction. A browser that was offline may bring an unticked quest or objective back when it syncs.",
    },
    {
      name: "reset_quest_progress",
      signIn: true,
      title: "Reset quest progress",
      summary: "Clear all quest progress for one game mode.",
      description: "Clears every completed quest, ticked objective, level and faction for one game mode. Confirm with the user first; it can't be undone.",
    },
  ],
} as const;

export type QuestToolName = (typeof QUEST_TOOL_GROUP)["tools"][number]["name"];
