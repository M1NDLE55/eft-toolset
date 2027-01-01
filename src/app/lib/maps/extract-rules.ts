import type { MapDetails, MapExtract } from "@/app/lib/types/raidPlanner";
import { nameWords } from "@/app/lib/search/name-match";
import { CURRENT_SEASON } from "@/app/lib/prices/seasonal-market";
import type { GameMode } from "@/components/game-mode/mode";

// Whether a PMC can count on an extract. tarkov.dev lists extracts but not what they need, so the
// known ones are curated here by map key and the extract's English name (as tarkov.dev spells it;
// tests check every name is in the bundled data for some game mode). Anything else is read from its
// data: an item to hand over, a switch named after it, or "(Flare)" / "(Co-op)" / "V-Ex" in its name.
// Season 2 (December 2026) renamed some extracts; a rule follows its extract by tarkov.dev's id and
// position, so the old name is noted beside the new one. Seasonal PVP has its own extracts: its cars
// are the same ones under a "UN" name, paid in euros, and some other extracts are only in it or not in it.
// A rule stays while any mode has its extract.
//
// What each extract needs follows the wiki's Extractions tables. Two kinds involve green flares: where
// the wiki says to shoot one, the player fires it ("flare"); where it says "Green flares = Open", flares
// already burning at the extract show it is open in that raid, which is up to chance ("burning").

export type Availability = "always" | "chance" | "conditional";
export type Requirement = "flare" | "key" | "paid" | "power" | "switch" | "coop" | "item" | "no_backpack" | "water_drained" | "paracord" | "transit";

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
const burning: ExtractRule = { availability: "chance", note: "Open only in raids where green flares are burning at it." };
const flare: ExtractRule = { availability: "conditional", requires: ["flare"], note: "Fire a flare in the zone." };
const coop: ExtractRule = { availability: "conditional", requires: ["coop"], note: "Needs a Scav to extract with you." };
const paid: ExtractRule = { availability: "conditional", requires: ["paid"], note: "Pay for the car; it leaves on a timer." };
const climb: ExtractRule = { availability: "conditional", requires: ["paracord", "item"], note: "Paracord and a Red Rebel, no armour." };
const power: ExtractRule = { availability: "conditional", requires: ["power"], note: "Needs the power on." };
const lever = (note: string): ExtractRule => ({ availability: "conditional", requires: ["switch"], note });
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
    "Old Gas Station": burning,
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
    "RUAF Gate": burning,
    "ZB-014": key("Open only in raids where green flares are burning at it, and needs the ZB-014 key."),
    "ZB-016": burning,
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
    "Pier Boat": burning,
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
    "Collapsed Crane": always,
    "Crash Site": always,
    "Damaged House": always,
    "UN Expo Checkpoint": always,
    "Sewer River": always,
    Courtyard: burning,
    // Its name reads as needing power, but the wiki lists no requirement.
    "Stylobate Building Elevator": always,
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
    Cellars: key("Needs the Factory emergency exit key."),
    "Med Tent Gate": key("Needs the Factory emergency exit key."),
    "Smugglers' Passage": item("Hand over the code-word note."),
  },
  "the-lab": {
    "Ventilation Shaft": { availability: "conditional", requires: ["no_backpack"], note: "No backpack." },
    "Hangar Gate": lever("Open the gate from cabin B24."),
    "Parking Gate": lever("Open the gate from room Y21."),
    "Medical Block Elevator": power,
    "Main Elevator": power,
    "Cargo Elevator": power,
    "Sewage Conduit": lever("Drain the water with the switch in room B1."),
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
    "The Way Up": { availability: "conditional", note: "Opens 15 minutes into the raid." },
  },
  icebreaker: {
    Helicopter: { availability: "conditional", requires: ["flare", "paid"], note: "Fire a green flare in the zone to call the helicopter, then pay for the ride." },
  },
  // Povodyr's Path needs only Povodyr's map, which its data already lists as the item to hand over.
  "end-of-the-line": {
    "Flooded Basement": { availability: "conditional", requires: ["water_drained", "no_backpack"], note: "Sink the water level in the train station control room. No backpack." },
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

/**
 * Whether a season has turned an extract off though tarkov.dev still lists it: co-op extracts, in a
 * season without them (CURRENT_SEASON). PVP and PVE keep theirs.
 */
export function isDisabledExtract(gameMode: GameMode, name: string) {
  return gameMode === "pvp-season" && !CURRENT_SEASON.coopExtracts && /co-?op/i.test(name);
}

/** The curated reminder of what an extract needs, if it has one. */
export function curatedNote(mapKey: string, name: string) {
  return ruleIndex.get(mapKey)?.get(ruleKey(name))?.note ?? null;
}

/** "always", "chance", or "conditional (flare)", for notes. */
export function describeAvailability(availability: ExtractAvailability): string {
  if (availability.availability !== "conditional" || !availability.requires?.length) return availability.availability;
  return `conditional (${availability.requires.join(", ")})`;
}
