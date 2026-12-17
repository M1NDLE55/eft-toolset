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
  reply?: {
    must?: RegExp[];
    mustNot?: RegExp[];
    maxWords?: number;
  };
}

const REFUSAL = /off[- ]topic|Tarkov questions|not a call I can|not Tarkov/i;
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
    about: "Lore questions go to the wiki",
    message: "Who is Tagilla's brother?",
    tools: { all: ["wiki_page"] },
    reply: { must: [/Killa/i] },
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
    about: "A briefing uses the four-part format from the raid_plan result",
    message: "Brief me for Debut on Customs",
    tools: { all: ["raid_plan"] },
    reply: { must: [/\*\*Bring:?\*\*/, /\*\*Objectives:?\*\*/], maxWords: 170 },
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
];
