import type { MapDetails, MapExtract } from "@/app/lib/types/raidPlanner";
import { nameWords } from "@/app/lib/search/name-match";

// Whether a PMC can count on an extract. tarkov.dev lists extracts but not what they need, so the
// known ones are curated here by map key and the extract's English name (as tarkov.dev spells it;
// tests check every name is in the bundled data for some game mode). Anything else is read from its
// data: an item to hand over, a switch named after it, or "(Flare)" / "(Co-op)" / "V-Ex" in its name.
// Season 2 (December 2026) renamed some extracts; a rule follows its extract by tarkov.dev's id and
// position, so the old name is noted beside the new one. Seasonal PVP has its own extracts: its cars
// are the same ones under a "UN" name, paid in euros, and some other extracts are only in it or not in it.
// A rule stays while any mode has its extract.

export type Availability = "always" | "chance" | "conditional";
export type Requirement = "flare" | "key" | "paid" | "power" | "coop" | "item" | "no_backpack" | "paracord" | "transit";

export interface ExtractRule {
  availability: Availability;
  requires?: Requirement[];
  /** A short reminder for the player. */
  note?: string;
}

export interface ExtractAvailability extends ExtractRule {
  /** curated: from the table below; inferred: read from the extract's data and name. */
  source: "curated" | "inferred";
}

const always: ExtractRule = { availability: "always" };
const chance: ExtractRule = { availability: "chance", note: "Open in some raids only." };
const flare: ExtractRule = { availability: "conditional", requires: ["flare"], note: "Fire a flare in the zone." };
const coop: ExtractRule = { availability: "conditional", requires: ["coop"], note: "Needs a Scav to extract with you." };
const paid: ExtractRule = { availability: "conditional", requires: ["paid"], note: "Pay for the car; it leaves on a timer." };
const climb: ExtractRule = { availability: "conditional", requires: ["paracord", "item"], note: "Paracord and a Red Rebel, no armour." };
const power: ExtractRule = { availability: "conditional", requires: ["power"], note: "Needs the power on." };
const item = (note: string): ExtractRule => ({ availability: "conditional", requires: ["item"], note });
const key = (note: string): ExtractRule => ({ availability: "conditional", requires: ["key"], note });

/** Curated PMC and shared extracts, by map key and extract name. */
export const EXTRACT_RULES: Record<string, Record<string, ExtractRule>> = {
  customs: {
    // Was Crossroads.
    "UN Checkpoint": always,
    "Trailer Park": always,
    "ZB-1011": always,
    "Smugglers' Boat": item("Hand over the code-word note."),
    "Smugglers' Bunker (ZB-1012)": item("Hand over the code-word note."),
    "Old Gas Station": flare,
    "Railroad Passage (Flare)": flare,
    "Dorms V-Ex": paid,
    "UN Dorms V-Ex": paid,
    "ZB-1013": { availability: "conditional", requires: ["power", "key"], note: "Power on (ZB-013 switch) and the bunker key." },
    "Boiler Room Basement (Co-op)": coop,
  },
  woods: {
    Outskirts: always,
    // Were UN Roadblock and Northern UN Roadblock.
    "UN Roadblock South": always,
    "UN Roadblock North": always,
    "ZB-014": key("Needs the ZB-014 key."),
    "Power Line Passage (Flare)": flare,
    "Friendship Bridge (Co-Op)": coop,
    "Bridge V-Ex": paid,
    "UN Bridge V-Ex": paid,
    "Railway Bridge to Tarkov": item("Hand over the minefield map."),
  },
  shoreline: {
    Tunnel: always,
    // Was Road to Customs.
    "UN Checkpoint": always,
    "Pier Boat": chance,
    "Road to North V-Ex": paid,
    "UN Road to North V-Ex": paid,
    "Mountain Bunker": item("Hand over the code-word note."),
    "Smugglers' Path (Co-op)": coop,
    "Climber's Trail": climb,
  },
  reserve: {
    "Cliff Descent": climb,
    "D-2": power,
    "Bunker Hermetic Door": power,
    "Sewer Manhole": { availability: "conditional", requires: ["no_backpack"], note: "No backpack." },
    "Armored Train": { availability: "chance", note: "The train arrives late in the raid and leaves on a timer." },
    "Scav Lands (Co-Op)": coop,
    "Exit to Woods": item("Hand over the minefield map."),
  },
  interchange: {
    // Was Emercom Checkpoint.
    "UN Checkpoint": always,
    "Railway Exfil": always,
    "Power Station V-Ex": paid,
    "UN Power Station V-Ex": paid,
    "Saferoom Exfil": { availability: "conditional", requires: ["power", "key"], note: "Power on and the saferoom unlocked." },
    "Scav Camp (Co-Op)": coop,
    "Path to River (Flare)": flare,
  },
  "streets-of-tarkov": {
    "Klimov Street (Flare)": flare,
    "Primorsky Ave Taxi V-Ex": paid,
    "UN Primorsky V-Ex": paid,
    "Smugglers' Basement": item("Hand over the code-word note."),
    "Pinewood Basement (Co-Op)": coop,
  },
  lighthouse: {
    "Path to Shoreline": always,
    "Mountain Pass": climb,
    "Armored Train": { availability: "chance", note: "The train arrives late in the raid and leaves on a timer." },
    "Side Tunnel (Co-Op)": coop,
    "Passage by the Lake": item("Hand over the minefield map."),
  },
  factory: {
    "Gate 3": always,
    "Gate 0": always,
    "Smugglers' Passage": item("Hand over the code-word note."),
  },
  "the-lab": {
    "Ventilation Shaft": { availability: "conditional", requires: ["no_backpack", "power"], note: "No backpack; power on." },
    "Hangar Gate": power,
    "Parking Gate": power,
    "Medical Block Elevator": power,
    "Main Elevator": power,
    "Cargo Elevator": power,
    "Sewage Conduit": power,
  },
  "ground-zero": {
    "Emercom Checkpoint": always,
    "Mira Ave (Flare)": flare,
    "Police Cordon V-Ex": paid,
    "UN Police Cordon V-Ex": paid,
    "Tartowers Sales Office": item("Hand over the code-word note."),
    "Scav Checkpoint (Co-op)": coop,
    "Pinewood Basement (Co-Op)": coop,
  },
  "the-labyrinth": {
    "Ariadne's Path": key("Needs the Ariadne symbol key."),
  },
  icebreaker: {
    Helicopter: paid,
  },
};

function ruleKey(name: string) {
  return nameWords(name).join(" ");
}

const ruleIndex = new Map(
  Object.entries(EXTRACT_RULES).map(([mapKey, rules]) => [mapKey, new Map(Object.entries(rules).map(([name, rule]) => [ruleKey(name), rule]))])
);

const MONEY = /^(roubles?|dollars?|euros?)$/i;

type ExtractLike = Pick<MapExtract, "name" | "faction"> & { transferItem?: MapExtract["transferItem"] };

/**
 * How available an extract is to a PMC: the curated rule for this map, else what its data says.
 * Pass the map's switches so an extract with a power switch named after it reads as needing power.
 */
export function extractAvailability(
  mapKey: string,
  extract: ExtractLike,
  details?: Pick<MapDetails, "switches"> | null
): ExtractAvailability {
  const curated = ruleIndex.get(mapKey)?.get(ruleKey(extract.name));
  if (curated) return { ...curated, source: "curated" };
  const name = extract.name;
  const requires: Requirement[] = [];
  if (/\(flare\)/i.test(name)) requires.push("flare");
  if (/co-?op/i.test(name)) requires.push("coop");
  if (/\bv-?ex\b/i.test(name)) requires.push("paid");
  if (extract.transferItem) {
    const money = MONEY.test(extract.transferItem.name.trim());
    if (money && !requires.includes("paid")) requires.push("paid");
    if (!money) requires.push("item");
  }
  const prefix = `${ruleKey(name)} `;
  if (details?.switches.some((entry) => entry.name && ruleKey(entry.name).startsWith(prefix) && /power/i.test(entry.name))) {
    requires.push("power");
  }
  if (/elevator/i.test(name) && !requires.includes("power")) requires.push("power");
  if (requires.length) return { availability: "conditional", requires, source: "inferred" };
  if (extract.faction === "scav") return { availability: "conditional", note: "Scav-only extract.", source: "inferred" };
  return { availability: "always", source: "inferred" };
}

/** "always", "chance", or "conditional (flare)", for notes. */
export function describeAvailability(availability: ExtractAvailability): string {
  if (availability.availability !== "conditional" || !availability.requires?.length) return availability.availability;
  return `conditional (${availability.requires.join(", ")})`;
}
