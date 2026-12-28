import { CURRENT_SEASON } from "@/app/lib/prices/seasonal-market";

export type AppLink = {
  /** Short label for the header navigation. */
  text: string;
  /** Longer label for the home page cards. */
  title: string;
  href: string;
  description: string;
};

/** Knight, the site's own AI agent: featured in the navigation, on home and in the footer. */
export const knightLink: AppLink = {
  text: "Knight",
  title: "Knight, AI tactical agent",
  href: "/knight",
  description: "Chat with Knight for live keep-or-sell calls, trader-level gun builds, stash routes, and Raid Briefings.",
};

export const appLinks: AppLink[] = [
  knightLink,
  {
    text: "Item prices",
    title: "Flea market prices",
    href: "/item",
    description: "Live flea and trader prices, the best place to sell, value per slot, and every task, barter and craft for any item.",
  },
  {
    text: "Maps",
    title: "Interactive maps",
    href: "/maps",
    description: "Every map with extracts, spawns, bosses and keys. Draw routes and notes right on the map and share them.",
  },
  {
    text: "Raid briefing",
    title: "Raid briefing",
    href: "/briefing",
    description: "Pick a map and your quests: the map with objectives marked, each quest's steps and the items to bring, live for your squad.",
  },
  {
    text: "Quests",
    title: "Quest tracker",
    href: "/quests",
    description: "Every quest by trader, map and level. Track progress, see what's available now and every item to keep.",
  },
  {
    text: "Gun builder",
    title: "Gun builder",
    href: "/gun-builder",
    description: "Mod weapons part by part with live recoil, ergonomics and cost, and find the lowest recoil build.",
  },
  {
    text: "Ammo",
    title: "Ammo chart",
    href: "/ammo",
    description: "Every round by calibre: penetration, damage, armor damage, recoil and live trader or flea prices.",
  },
  {
    text: "Item groups",
    title: "Item groups",
    href: "/item-groups",
    description: "Watchlists of loot with live best-sell prices and totals.",
  },
];

/** Header navigation: Knight first, then the tools and the AI assistants (MCP) page. */
export const navLinks: { text: string; href: string }[] = [...appLinks, { text: "MCP", href: "/mcp" }];

/** The current season's page: on the home page and in the footer, not the header, which is full. */
export const seasonLink = { text: CURRENT_SEASON.name, href: "/season", description: `${CURRENT_SEASON.name}'s rules, dates and modifiers, with a points calculator.` };

/** Reference pages listed in the site footer next to the main tools. */
export const guideLinks: { text: string; href: string }[] = [
  { text: `${CURRENT_SEASON.name} modifiers`, href: seasonLink.href },
  { text: "PVE flea prices", href: "/flea-market/pve" },
  { text: "Seasonal flea prices", href: "/flea-market/seasonal" },
  { text: "Best weapon builds", href: "/gun-builder/best" },
  { text: "Gunsmith builds", href: "/gun-builder/gunsmith" },
  { text: "Keys by map", href: "/keys" },
];
