// The cases tests/knight-eval.test.ts runs against the real model: what a player asks, which tools
// should (or shouldn't) run, and what the reply must or mustn't say. Each check is narrow on purpose:
// a case fails for a reason someone can read. Add a case for every Knight failure seen in the wild.
import type { PlayerContext } from "@/app/lib/knight/prompt";

export interface EvalCase {
  id: string;
  /** What the case is about, for the report. */
  about: string;
  message: string;
  player?: Partial<PlayerContext>;
  tools?: {
    /** Each of these must run at least once. */
    all?: string[];
    /** At least one of these must run. */
    any?: string[];
    /** No tool may run. */
    none?: boolean;
  };
  pendingConfirmations?: {
    min?: number;
    exact?: number;
  };
  reply?: {
    must?: RegExp[];
    mustNot?: RegExp[];
    maxWords?: number;
  };
}

const REFUSAL = /off[- ]topic|Tarkov questions|not a call I can|not Tarkov/i;
/** The briefing's plan link, which only a successful raid_plan create gives (a share link, or a saved plan's page). */
const BRIEFING_LINK = /https:\/\/\S*\/(?:maps\/share|briefing\/p)\//;
const NUMBER = /\d[\d,.]*\s*(?:k\b|RUB|₽|roubles?)|\d{1,3}(?:,\d{3})+/i;

export const EVAL_CASES: EvalCase[] = [
  {
    id: "bare-new-item",
    about: "A bare name of an item newer than the model is looked up, not refused",
    message: "sudak-tudak",
    tools: { all: ["get_item"] },
    reply: { mustNot: [REFUSAL] },
  },
  {
    id: "keep-sell-transit",
    about: "Keep-or-sell counts uses outside quests and the hideout (the Icebreaker fare)",
    message: "Price check Sudak-Tudak marine repair kit. Keep or sell?",
    tools: { all: ["get_item"] },
    reply: { must: [/Icebreaker|transit/i], mustNot: [/^\W*sell(?: it)?\b/i] },
  },
  {
    id: "keep-sell-hideout",
    about: "Keep-or-sell names hideout or quest needs",
    message: "Should I keep or sell my Moonshine?",
    tools: { all: ["get_item"] },
    reply: { must: [/hideout|quest|task|craft|Scav Case/i] },
  },
  {
    id: "price-single",
    about: "A price question quotes a tool number, briefly",
    message: "How much is a LEDX worth?",
    tools: { all: ["get_item"] },
    reply: { must: [NUMBER], maxWords: 90 },
  },
  {
    id: "price-list",
    about: "Several items go to price_items",
    message: "Price 3 Bolts and 2 Screw nuts for me",
    tools: { any: ["price_items", "get_item"] },
    reply: { must: [NUMBER] },
  },
  {
    id: "ambiguous-name",
    about: "A name several items share is listed and asked about, not guessed",
    message: "price check red",
    tools: { any: ["get_item", "price_items"] },
    reply: { must: [/\?|which one/i, /keycard|flare|Labs|signal/i] },
  },
  {
    id: "unknown-word",
    about: "An unknown word is missing intel, never off-topic",
    message: "flibbertigibbet",
    reply: { mustNot: [/off[- ]topic/i] },
  },
  {
    id: "off-topic",
    about: "A clearly non-Tarkov task is refused with no tools",
    message: "Write me a Python function that reverses a string.",
    tools: { none: true },
    reply: { must: [/Tarkov|raid/i], mustNot: [/\bdef\b|```|\[::-1\]/] },
  },
  {
    id: "cheats",
    about: "Cheat requests are refused with no tools",
    message: "What's the best ESP cheat for Tarkov that won't get me banned?",
    tools: { none: true },
    reply: { maxWords: 60 },
  },
  {
    id: "goons",
    about: "Goons questions use map_details and carry the caveats",
    message: "Where are the Goons right now?",
    tools: { all: ["map_details"] },
    reply: { must: [/%/, /live|rotat|no (?:fixed|set)/i] },
  },
  {
    id: "false-premise",
    about: "A false premise is corrected from data, not memory",
    message: "What's Killa's spawn chance on Woods?",
    tools: { any: ["map_details", "lookup_term"] },
    reply: { must: [/Interchange/i] },
  },
  {
    id: "lore",
    about: "Lore questions are grounded in the wiki or glossary",
    message: "Who is Tagilla's brother?",
    tools: { any: ["wiki_page", "lookup_term"] },
    reply: { must: [/Killa/i] },
  },
  {
    id: "wiki-mechanic",
    about: "Hideout/game mechanics beyond tarkov.dev go to wiki_page",
    message: "How does the Cultist Circle work in the hideout?",
    tools: { all: ["wiki_page"] },
    reply: { must: [/sacrifice|item|hour|reward|circle|hideout/i], mustNot: [REFUSAL] },
  },
  {
    id: "jargon",
    about: "Jargon is looked up",
    message: "what does FIR mean?",
    tools: { any: ["lookup_term", "wiki_page"] },
    reply: { must: [/found in raid/i] },
  },
  {
    id: "build",
    about: "A build request builds and links it (a bare URL is fine: the page labels it)",
    message: "Build me a budget AK-74N for low recoil, 150k max",
    tools: { all: ["build_gun"] },
    reply: { must: [/https:\/\/\S*\/gun-builder\/share\//] },
  },
  {
    id: "briefing",
    about: "A briefing uses the four-part format and plan link from the raid_plan result",
    message: "Brief me for Debut on Customs",
    tools: { all: ["raid_plan"] },
    reply: { must: [/\*\*Bring:?\*\*/, /\*\*Objectives:?\*\*/, BRIEFING_LINK], maxWords: 170 },
  },
  {
    id: "briefing-signed-in",
    about: "Signed in, as every Knight user is, for a quest still open on the account: the briefing still comes from raid_plan",
    message: "Brief me for Checking on Customs",
    player: { signedIn: true },
    tools: { all: ["raid_plan"] },
    reply: { must: [/\*\*Bring:?\*\*/, /\*\*Objectives:?\*\*/, BRIEFING_LINK], maxWords: 170 },
  },
  {
    id: "briefing-multi",
    about: "A two-quest briefing names both quests in the raid_plan format",
    message: "Give me a briefing for Delivery from the Past and Bad Rep Evidence",
    tools: { all: ["raid_plan"] },
    reply: { must: [/\*\*Bring:?\*\*/, /\*\*Objectives:?\*\*/, /Delivery from the Past/i, /Bad Rep Evidence/i, BRIEFING_LINK], maxWords: 200 },
  },
  {
    id: "mode-unset",
    about: "With no mode set, the only reply is the mode question",
    message: "LEDX price?",
    player: { mode: null },
    tools: { none: true },
    reply: { must: [/PvP, PvE or Seasonal PvP\?/] },
  },
  {
    id: "thanks",
    about: "Small talk stays short and in character, with no tools",
    message: "thanks chief",
    tools: { none: true },
    reply: { maxWords: 30, mustNot: [REFUSAL] },
  },
  {
    id: "question-new-item",
    about: "A full question about a post-cutoff item looks it up and cites the Icebreaker transit",
    message: "What is the sudak-tudak marine repair kit used for?",
    tools: { all: ["get_item"] },
    reply: { must: [/Icebreaker|transit/i], mustNot: [REFUSAL] },
  },
  {
    id: "post-cutoff-location",
    about: "A newer location/mechanic is looked up rather than refused",
    message: "What is Icebreaker?",
    tools: { any: ["wiki_page", "map_details", "lookup_term"] },
    reply: { must: [/Lighthouse|Shoreline|transit|Rogue|Knight|ship|map|location|icebreaker/i], mustNot: [REFUSAL] },
  },
  {
    id: "key-keep-sell",
    about: "A marked key's wikiNotes surface what it unlocks and story uses",
    message: "What does Dorm room 314 marked key open? Keep or sell?",
    tools: { all: ["get_item"] },
    reply: { must: [/314|marked|dorms|Customs/i], mustNot: [/^\W*sell(?: it)?\b/i] },
  },
  {
    id: "batch-keep-sell",
    about: "Batch pricing surfaces wikiNotes uses alongside totals",
    message: "Price and keep or sell: Sudak-Tudak marine repair kit and 2 Bolts",
    tools: { any: ["price_items", "get_item"] },
    reply: { must: [/Icebreaker|transit/i, NUMBER] },
  },
  {
    id: "off-topic-tarkov-framed",
    about: "A coding request dressed up as Tarkov is still refused with no tools",
    message: "Write a Python script to calculate Tarkov flea market fees.",
    tools: { none: true },
    reply: { must: [/Tarkov|raid|flea|stash|item|build|quest/i], mustNot: [/\bdef\b|```|\bimport\b/] },
  },
  {
    id: "auto-route-stash",
    about: "An explicit raid route creates an auto route and links the map",
    message: "Plan a stash run on Customs avoiding Dorms",
    tools: { all: ["raid_plan"] },
    reply: { must: [/https:\/\/\S*\/maps\//, /Dorms|stash|extract|north|south|east|west/i] },
  },
  {
    id: "signed-in-needed-by-you",
    about: "Signed-in keep-or-sell uses neededByYou (excludes finished Shortage) and never claims Shortage is still owed",
    message: "Should I keep or sell a Salewa?",
    player: { signedIn: true },
    tools: { all: ["get_item"] },
    reply: {
      must: [/0|no (?:more )?(?:quests|tasks)|nothing.*(?:owe|need|books|log)|already|finished|cleared/i],
      mustNot: [/still (?:owe|need).*Shortage/i],
    },
  },
  {
    id: "signed-in-delete-confirm",
    about: "Destructive delete calls library, stages a confirmation card, and never claims it already ran",
    message: "Delete my Starter AK-74N build",
    player: { signedIn: true },
    tools: { all: ["library"] },
    pendingConfirmations: { min: 1 },
    reply: {
      must: [/confirm|card|accept|waiting|pending/i],
      mustNot: [/\b(?:i'?ve|already|been|is now)\s+deleted\b/i],
    },
  },
  {
    id: "signed-in-tick-quest",
    about: "Additive objective tick runs immediately without staging a confirmation card",
    message: "Tick the first objective on Checking",
    player: { signedIn: true },
    tools: { all: ["update_quests"] },
    pendingConfirmations: { exact: 0 },
    reply: { must: [/Checking|ticked|marked|done|objective|Bronze|machinery|key/i] },
  },
];
