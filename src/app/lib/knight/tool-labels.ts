// What the chat shows while a Knight tool runs. Plain data, so the page can import it too.

export const KNIGHT_TOOL_LABELS: Readonly<Record<string, string>> = {
  get_item: "Checking item intel",
  price_items: "Pricing items",
  build_gun: "Building loadout",
  weapon_and_ammo: "Checking weapon and ammo",
  map_details: "Scanning map",
  lookup_term: "Checking glossary",
  wiki_page: "Reading EFT Wiki",
  quests: "Checking quests",
  update_quests: "Updating quest progress",
  raid_plan: "Working on raid briefing",
  library: "Checking library",
  links: "Handling links",
  data_status: "Checking data freshness",
};

export function knightToolLabel(name: string): string {
  return KNIGHT_TOOL_LABELS[name] ?? "Working";
}
