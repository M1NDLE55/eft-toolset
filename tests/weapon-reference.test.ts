import { describe, expect, it } from "vitest";
import type { CatalogEntry, CatalogItem } from "@/app/lib/cache/types";
import { indexCatalog, matchItemReference } from "@/app/lib/search/item-reference";
import { matchWeapon, weaponsDescribed, weaponsNear, weaponsStarting } from "@/app/lib/search/weapon-reference";

// Names and short names as tarkov.dev gives them.
const WEAPONS: [name: string, shortName: string][] = [
  ["Colt M4A1 5.56x45 assault rifle", "M4A1"],
  ["Colt M45A1 .45 ACP pistol", "M45A1"],
  ["Colt M1911A1 .45 ACP pistol", "M1911A1"],
  ["Colt M16A1 5.56x45 assault rifle", "M16A1"],
  ["Colt M16A2 5.56x45 assault rifle", "M16A2"],
  ["HK 416A5 5.56x45 assault rifle", "HK 416A5"],
  ["HK 416A5 5.56x45 assault rifle (RAL 8000)", "HK 416A5"],
  ["HK 417A2 7.62x51 battle rifle", "HK 417A2"],
  ["HK MP5 9x19 submachine gun (Navy 3 Round Burst)", "MP5"],
  ["HK MP5K 9x19 submachine gun", "MP5K-N"],
  ["HK MP7A1 4.6x30 submachine gun", "MP7A1"],
  ["HK MP7A2 4.6x30 submachine gun", "MP7A2"],
  ["HK UMP .45 ACP submachine gun", "UMP 45"],
  ["Makarov PM 9x18PM pistol", "PM"],
  ["Makarov PM (t) 9x18PM pistol", "PM (t)"],
  ["Glock 17 9x19 pistol", "Glock 17"],
  ["Glock 18C 9x19 machine pistol", "Glock 18C"],
  ["Glock 19X 9x19 pistol", "Glock 19X"],
  ["TDI KRISS Vector Gen.2 .45 ACP submachine gun", "Vector .45ACP"],
  ["TDI KRISS Vector Gen.2 9x19 submachine gun", "Vector 9x19"],
  ["IWI UZI PRO SMG 9x19 submachine gun", "UZI PRO SMG"],
  ["IWI UZI PRO Pistol 9x19 submachine gun", "UZI PRO Pistol"],
  ["Desert Tech MDR 5.56x45 assault rifle", "MDR"],
  ["Desert Tech MDR 7.62x51 assault rifle", "MDR"],
  ["FN SCAR-H 7.62x51 assault rifle", "Mk 17"],
  ["FN SCAR-H 7.62x51 assault rifle (FDE)", "Mk 17"],
  ["FN SCAR-H X-17 7.62x51 assault rifle", "X-17"],
  ["FN SCAR-L 5.56x45 assault rifle", "Mk 16"],
  ["CMMG Mk47 Mutant 7.62x39 assault rifle", "Mk47"],
  ["SIG MCX .300 Blackout assault rifle", "MCX"],
  ["SIG MCX-SPEAR 6.8x51 assault rifle", "SPEAR 6.8"],
  ["PP-9 Klin 9x18PMM submachine gun", "PP-9 Klin"],
  ["PP-91 Kedr 9x18PM submachine gun", "PP-91 Kedr"],
  ["PP-91-01 Kedr-B 9x18PM submachine gun", "PP-91-01 Kedr-B"],
  ["ADAR 2-15 5.56x45 carbine", "ADAR 2-15"],
  ["Molot Arms VPO-215 Gornostay .366 TKM bolt-action rifle", "VPO-215 Gornostay"],
  ["Saiga-12K 12ga automatic shotgun", "Saiga-12K FA"],
  ["Saiga-12K ver.10 12ga semi-automatic shotgun", "Saiga-12K"],
  ["MP-43 12ga sawed-off double-barrel shotgun", "Sawed-off"],
  ["MP-43-1C 12ga double-barrel shotgun", "MP-43-1C"],
  ["MPS Auto Assault-12 Gen 1 12ga automatic shotgun", "AA-12 Gen 1"],
  ["MPS Auto Assault-12 Gen 2 12ga automatic shotgun", "AA-12 Gen 2"],
  ["TOZ Simonov SKS 7.62x39 carbine", "SKS"],
  ["Molot Arms Simonov OP-SKS 7.62x39 carbine", "OP-SKS"],
  ["Mosin 7.62x54R bolt-action rifle (Infantry)", "Mosin Infantry"],
  ["Mosin 7.62x54R bolt-action rifle (Sniper)", "Mosin Sniper"],
  ["Kalashnikov AKS-74U 5.45x39 assault rifle", "AKS-74U"],
  ["DS Arms SA58 7.62x51 assault rifle", "SA58"],
  ["Rifle Dynamics RD-704 7.62x39 assault rifle", "RD-704"],
  ["Magnum Research Desert Eagle L5 .357 pistol", "Desert Eagle L5"],
  ["Magnum Research Desert Eagle L5 .50 AE pistol", "Desert Eagle L5"],
  ["Knight's Armament Company SR-25 7.62x51 marksman rifle", "SR-25"],
  ["RSP-30 reactive signal cartridge (Red)", "Red"],
];
const weapons: CatalogItem[] = WEAPONS.map(([name, shortName]) => ({ id: name, name, shortName, normalizedName: null, gridImageLink: null }));

/** The short name it reads as, the full names when several fit, or null. */
function read(reference: string) {
  const match = matchWeapon(weapons, reference);
  if (!match) return null;
  if (match.status === "none") return { near: match.near.map((weapon) => weapon.shortName) };
  return match.status === "found" ? match.weapon.name : match.weapons.map((weapon) => weapon.name);
}

describe("weapon references", () => {
  it.each([
    // A model number without its variant letters, with or without the maker, however it is spaced.
    ["Colt M4", "Colt M4A1 5.56x45 assault rifle"],
    ["the M4 carbine", "Colt M4A1 5.56x45 assault rifle"],
    ["M45", "Colt M45A1 .45 ACP pistol"],
    ["1911", "Colt M1911A1 .45 ACP pistol"],
    ["HK416", "HK 416A5 5.56x45 assault rifle"],
    ["HK 416 A5", "HK 416A5 5.56x45 assault rifle"],
    ["417", "HK 417A2 7.62x51 battle rifle"],
    ["MP 5", "HK MP5 9x19 submachine gun (Navy 3 Round Burst)"],
    ["UMP-45", "HK UMP .45 ACP submachine gun"],
    ["SR25", "Knight's Armament Company SR-25 7.62x51 marksman rifle"],
    ["Mk17", "FN SCAR-H 7.62x51 assault rifle"],
    // The calibre picks between versions.
    ["Kriss Vector 9mm", "TDI KRISS Vector Gen.2 9x19 submachine gun"],
    ["Vector 45", "TDI KRISS Vector Gen.2 .45 ACP submachine gun"],
    ["MDR 556", "Desert Tech MDR 5.56x45 assault rifle"],
    ["MDR 7.62", "Desert Tech MDR 7.62x51 assault rifle"],
    // The plain name of one weapon, which others add to.
    ["SCAR-H", "FN SCAR-H 7.62x51 assault rifle"],
    ["Kedr", "PP-91 Kedr 9x18PM submachine gun"],
    ["SKS 7.62x39", "TOZ Simonov SKS 7.62x39 carbine"],
    ["MCX Spear", "SIG MCX-SPEAR 6.8x51 assault rifle"],
    ["SCAR-H FDE", "FN SCAR-H 7.62x51 assault rifle (FDE)"],
    // Whole words come before joined ones and before a bare number as a calibre.
    ["PP-9", "PP-9 Klin 9x18PMM submachine gun"],
    ["2-15", "ADAR 2-15 5.56x45 carbine"],
    // Players' names for them.
    ["G17", "Glock 17 9x19 pistol"],
    ["Makarov", "Makarov PM 9x18PM pistol"],
    ["Makarov PM", "Makarov PM 9x18PM pistol"],
    ["AKSU", "Kalashnikov AKS-74U 5.45x39 assault rifle"],
    ["Vector SMG 45", "TDI KRISS Vector Gen.2 .45 ACP submachine gun"],
    ["UZI PRO SMG", "IWI UZI PRO SMG 9x19 submachine gun"],
    ["IWI UZI PRO SMG", "IWI UZI PRO SMG 9x19 submachine gun"],
    ["UZI Pistol", "IWI UZI PRO Pistol 9x19 submachine gun"],
    ["SR-25 DMR", "Knight's Armament Company SR-25 7.62x51 marksman rifle"],
    ["FN FAL", "DS Arms SA58 7.62x51 assault rifle"],
    ["FN FAL rifle", "DS Arms SA58 7.62x51 assault rifle"],
    ["Mosin Nagant sniper", "Mosin 7.62x54R bolt-action rifle (Sniper)"],
  ])("reads %j as %s", (reference, name) => {
    expect(read(reference)).toBe(name);
  });

  it.each([
    ["Colt M16", ["Colt M16A1 5.56x45 assault rifle", "Colt M16A2 5.56x45 assault rifle"]],
    ["MP7", ["HK MP7A1 4.6x30 submachine gun", "HK MP7A2 4.6x30 submachine gun"]],
    ["Glock", ["Glock 17 9x19 pistol", "Glock 19X 9x19 pistol", "Glock 18C 9x19 machine pistol"]],
    ["Mosin Nagant", ["Mosin 7.62x54R bolt-action rifle (Sniper)", "Mosin 7.62x54R bolt-action rifle (Infantry)"]],
    ["AA12", ["MPS Auto Assault-12 Gen 1 12ga automatic shotgun", "MPS Auto Assault-12 Gen 2 12ga automatic shotgun"]],
    ["Deagle", ["Magnum Research Desert Eagle L5 .357 pistol", "Magnum Research Desert Eagle L5 .50 AE pistol"]],
    // A calibre and class describe every such weapon, whichever ranks first.
    ["9x19 pistol", ["Glock 17 9x19 pistol", "Glock 19X 9x19 pistol", "Glock 18C 9x19 machine pistol"]],
    ["7.62x51 rifle", ["HK 417A2 7.62x51 battle rifle", "FN SCAR-H 7.62x51 assault rifle", "DS Arms SA58 7.62x51 assault rifle", "FN SCAR-H X-17 7.62x51 assault rifle", "Desert Tech MDR 7.62x51 assault rifle", "Knight's Armament Company SR-25 7.62x51 marksman rifle"]],
    // In players' words too, though one weapon has "SMG" in its name and another "Pistol".
    ...["9x19 submachine gun", "9x19 SMG", "9x19 SMGs"].map((reference): [string, string[]] => [
      reference,
      ["HK MP5K 9x19 submachine gun", "IWI UZI PRO SMG 9x19 submachine gun", "IWI UZI PRO Pistol 9x19 submachine gun", "TDI KRISS Vector Gen.2 9x19 submachine gun", "HK MP5 9x19 submachine gun (Navy 3 Round Burst)"],
    ]),

    // With a maker too: "SMG" in the model of one doesn't choose it.
    ...["IWI 9x19 submachine gun", "IWI 9x19 SMG", "IWI 9x19 SMGs", "IWI SMG"].map((reference): [string, string[]] => [
      reference,
      ["IWI UZI PRO SMG 9x19 submachine gun", "IWI UZI PRO Pistol 9x19 submachine gun"],
    ]),
    // "the" says nothing, and "gun" is any class.
    ["the 9x19 pistol", ["Glock 17 9x19 pistol", "Glock 19X 9x19 pistol", "Glock 18C 9x19 machine pistol"]],
    [".45 gun", ["Colt M45A1 .45 ACP pistol", "Colt M1911A1 .45 ACP pistol", "HK UMP .45 ACP submachine gun", "TDI KRISS Vector Gen.2 .45 ACP submachine gun"]],
    // Players call carbines rifles and rifles carbines.
    ["Colt carbine", ["Colt M4A1 5.56x45 assault rifle", "Colt M16A1 5.56x45 assault rifle", "Colt M16A2 5.56x45 assault rifle"]],
    ["Mosin rifle carbine", ["Mosin 7.62x54R bolt-action rifle (Sniper)", "Mosin 7.62x54R bolt-action rifle (Infantry)"]],
    ["7.62x54R carbine", ["Mosin 7.62x54R bolt-action rifle (Sniper)", "Mosin 7.62x54R bolt-action rifle (Infantry)"]],
    // The MPs that are SMGs, not the shotguns.
    ["MP SMG", ["HK MP5K 9x19 submachine gun", "HK MP7A1 4.6x30 submachine gun", "HK MP7A2 4.6x30 submachine gun", "HK MP5 9x19 submachine gun (Navy 3 Round Burst)"]],
    ["Auto Assault shotgun", ["MPS Auto Assault-12 Gen 1 12ga automatic shotgun", "MPS Auto Assault-12 Gen 2 12ga automatic shotgun"]],
    // A maker isn't a model, so neither is the plain name of what it asks for.
    ["SIG rifle", ["SIG MCX-SPEAR 6.8x51 assault rifle", "SIG MCX .300 Blackout assault rifle"]],
    // Neither is the plain one: the ver.10 is the "Saiga-12K", and the other MP-43 is the "Sawed-off".
    ["Saiga 12", ["Saiga-12K 12ga automatic shotgun", "Saiga-12K ver.10 12ga semi-automatic shotgun"]],
    ["MP-43", ["MP-43-1C 12ga double-barrel shotgun", "MP-43 12ga sawed-off double-barrel shotgun"]],
  ])("leaves %j to the caller, naming the weapons it fits", (reference, names) => {
    expect(read(reference)).toEqual(names);
  });

  it.each(["", "rifle", "9x19", "the rifle", "9x19 suppressor", "pistol grip", "5.56", "Armament", "A1", "red", "HK 416A5 grip", "M4A1 upper receiver", "AK-47", "M249"])(
    "doesn't read %j as a weapon",
    (reference) => {
      expect(read(reference)).toBeNull();
    }
  );

  it("says no weapon is of a calibre and class, rather than taking one of another", () => {
    expect(read("6.8x51 SMG")).toEqual({ near: ["SPEAR 6.8"] });
    expect(read(".338 pistol")).toBeNull();
    // Nor of a maker's, or of several models that share a name. Before: a Glock 19X for a cheap build.
    const glocks = { near: ["Glock 17", "Glock 18C", "Glock 19X"] };
    expect(read("Glock rifle")).toEqual(glocks);
    expect(read("Glock .45 pistol")).toEqual(glocks);
    expect(read("CMMG SMG")).toEqual({ near: ["Mk47"] });
    expect(read("Knight's Armament pistol")).toEqual({ near: ["SR-25"] });
    expect(read("Kriss rifle")).toEqual({ near: ["Vector .45ACP", "Vector 9x19"] });
    expect(read("SCAR SMG")).toMatchObject({ near: expect.arrayContaining(["Mk 17"]) });
    // The class word alone, not the Type 20 or any maker's "Arms".
    expect(read("AR-type")).toBeNull();
  });

  // One request however it is worded: each of these once picked a weapon, or refused, by its spelling.
  it.each<[string, string[]]>([
    ["IWI 9mm SMG", ["IWI 9 mm SMG", "the IWI 9mm SMG", "an IWI 9 mm sub-machine gun", "IWI 9mm submachinegun", "IWI 9x19 SMG", "IWI 9 x 19 SMG", "IWI 9x 19 SMG", "IWI 9×19mm SMGs"]],
    ["IWI handgun", ["IWI pistol", "IWI 9x19 pistol", "IWI 9 mm hand gun", "any IWI pistols", "IWI 9x 19 pistol"]],
    ["MP SMG", ["the MP SMG", "any MP sub machine gun", "MP submachine guns"]],
    ["9x19 pistol", ["9 x 19 pistol", "9x19mm pistol", "any 9×19 hand gun"]],
    ["5.56 rifle", ["5.56mm rifle", "5.56 mm rifle", "556 rifles", "a 5.56 x 45 rifle"]],
    [".45 SMG", [".45 ACP SMG", ".45ACP SMG", "45ACP submachine gun", "45 ACP SMGs"]],
    ["12ga shotgun", ["12 ga shotgun", "12 gauge shotgun", "12-gauge shot gun"]],
    ["HK 5.56 rifle", ["HK 5.56mm rifle", "HK 5.56 mm rifle", "an HK 5.56 x 45 rifle"]],
    ["Glock 19X", ["Glock 19X 9mm", "Glock 19X 9 mm", "the Glock 19X 9 x 19"]],
    ["M4", ["an M4", "any M4", "M4 5.56 mm"]],
  ])("reads %j the same in other words", (reference, others) => {
    const expected = read(reference);
    expect(expected).not.toBeNull();
    const sorted = (match: ReturnType<typeof read>) => (Array.isArray(match) ? match.toSorted() : match);
    for (const other of others) expect(sorted(read(other)), other).toEqual(sorted(expected));
  });

  it("asks which weapon of a bare calibre is meant, where only a weapon can be", () => {
    const pistols = ["Glock 17 9x19 pistol", "Glock 19X 9x19 pistol", "Glock 18C 9x19 machine pistol"];
    const described = (reference: string) => weaponsDescribed(weapons, reference).map((weapon) => weapon.name);
    for (const reference of ["9x19", "9 mm", "9mm"]) expect(described(reference)).toEqual(expect.arrayContaining(pistols));
    expect(described("45ACP")).toEqual(described(".45"));
    expect(described("45ACP")).toHaveLength(4);
    expect(described("any weapon").length).toBeGreaterThan(20);
    // Not a name, nor anything else.
    for (const reference of ["M4", "Glock", "rifle", "suppressor"]) expect(described(reference)).toEqual([]);
  });

  // Words that are also properties of every object threw a TypeError as nicknames.
  it.each(["constructor", "__proto__", "HK constructor", "toString valueOf"])("reads %j as nobody's nickname", (reference) => {
    expect(read(reference)).toBeNull();
  });
});

describe("weapons a broad name starts", () => {
  const starting = (reference: string) => weaponsStarting(weapons, reference).map((weapon) => weapon.shortName);

  it("takes model words, calibres and classes, but no bare number as a calibre", () => {
    expect(starting("Glock")).toEqual(["Glock 17", "Glock 18C", "Glock 19X"]);
    expect(starting("AK")).toEqual(["AKS-74U"]);
    expect(starting("Mk 7.62x39")).toEqual(["Mk47"]);
    expect(starting("9x19 pistol")).toEqual(["Glock 17", "Glock 18C", "Glock 19X"]);
    // Not every MP with a 7.62 or 9 mm calibre.
    expect(starting("MP 7")).toEqual(["MP7A1", "MP7A2"]);
    expect(starting("MP 9")).toEqual([]);
    // Its name says pistol, but it is an SMG.
    expect(starting("9x19 pistols")).toEqual(starting("9x19 pistol"));
    expect(starting("9x19 pistol")).not.toContain("UZI PRO Pistol");
    expect(starting("UZI PRO")).toEqual(["UZI PRO SMG", "UZI PRO Pistol"]);
    expect(starting("M 16")).toEqual(["M16A1", "M16A2"]);
  });
});

describe("weapons among other items", () => {
  const entry = (name: string, shortName: string): CatalogEntry => [name, name, shortName, null, null] as unknown as CatalogEntry;
  const types: Record<string, string[]> = {
    ...Object.fromEntries(WEAPONS.map(([name]) => [name, ["gun"]])),
    "HK UMP polymer stock": ["mods"],
    "KRISS Vector side rail": ["mods"],
    "M4A1 front sight": ["mods"],
    "Zulu Nylon Gear M4 Reduced Signature Chest Rig (Ranger Green)": ["rig", "wearable"],
    "Wiley X SPEAR ballistic goggles (Black)": ["glasses", "wearable"],
    "OPSMEN Earmor M32 headset": ["headphones"],
    "9x21mm BT gzh": ["ammo"],
    "40mm VOG-25 grenade": ["ammo"],
    "FN40GL Mk2 40mm grenade launcher": ["gun"],
    "MP-43 12ga 750mm barrel": ["mods"],
  };
  const index = indexCatalog([
    ...WEAPONS.map(([name, shortName]) => entry(name, shortName)),
    entry("HK UMP polymer stock", "UMP"),
    entry("KRISS Vector side rail", "Vector rail"),
    entry("M4A1 front sight", "M4A1"),
    entry("Zulu Nylon Gear M4 Reduced Signature Chest Rig (Ranger Green)", "M4 RSCR"),
    entry("Wiley X SPEAR ballistic goggles (Black)", "Goggles"),
    entry("OPSMEN Earmor M32 headset", "M32"),
    entry("9x18mm PM PS gs PPO", "PS PPO"),
    entry("9x21mm BT gzh", "BT"),
    entry("40mm VOG-25 grenade", "VOG-25"),
    entry("FN40GL Mk2 40mm grenade launcher", "FN40GL"),
    entry("MP-43 12ga 750mm barrel", "MP-43 750mm"),
  ]);
  const match = (reference: string) => matchItemReference(index, reference, { typesOf: (item) => types[item.name] });

  it("prefers the weapon to a part that has its name for a short name", () => {
    expect(match("UMP")).toMatchObject({ status: "found", item: { name: "HK UMP .45 ACP submachine gun" } });
    expect(match("M4")).toMatchObject({ status: "found", item: { name: "Colt M4A1 5.56x45 assault rifle" } });
    expect(match("Makarov")).toMatchObject({ status: "found", item: { name: "Makarov PM 9x18PM pistol" } });
    expect(match("Kriss Vector")).toMatchObject({ status: "ambiguous", candidates: ["TDI KRISS Vector Gen.2 9x19 submachine gun", "TDI KRISS Vector Gen.2 .45 ACP submachine gun"] });
  });

  it("keeps other kinds of item that go by the name", () => {
    expect(match("M32")).toMatchObject({ status: "found", item: { name: "OPSMEN Earmor M32 headset" }, matchedBy: "shortName" });
    expect(match("Spear")).toEqual({ status: "ambiguous", candidates: ["SIG MCX-SPEAR 6.8x51 assault rifle", "Wiley X SPEAR ballistic goggles (Black)"] });
  });

  it("offers the weapons of a calibre when none is of the class", () => {
    expect(match("6.8x51 SMG")).toEqual({ status: "none", suggestions: ["SIG MCX-SPEAR 6.8x51 assault rifle"] });
  });

  it("leaves a round to the search, and a part of a double-barrel shotgun", () => {
    expect(match("9 mm BT")).toMatchObject({ status: "found", item: { name: "9x21mm BT gzh" } });
    expect(match("9mm BT")).toMatchObject({ status: "found", item: { name: "9x21mm BT gzh" } });
    expect(match("9mm PM")).toMatchObject({ status: "found", item: { name: "Makarov PM 9x18PM pistol" } });
    expect(match("MP-43 barrel")).toMatchObject({ status: "found", item: { name: "MP-43 12ga 750mm barrel" } });
    expect(match("MP-43 double barrel")).toMatchObject({ status: "ambiguous" });
    expect(match("40mm grenade")).toMatchObject({ status: "found", item: { name: "40mm VOG-25 grenade" } });
    expect(match("40mm grenade launcher")).toMatchObject({ status: "found", item: { name: "FN40GL Mk2 40mm grenade launcher" } });
  });

  it("takes the part a weapon's class has in it, unless the class is meant", () => {
    const lever = "Marlin MXLR .308 ME lever-action rifle";
    const sako = "Sako TRG M10 .338 LM bolt-action sniper rifle";
    const parts: Record<string, string[]> = { [lever]: ["gun"], [sako]: ["gun"], "MXLR loop lever": ["mods"], "Sako TRG M10 .338 LM bolt assembly": ["mods"] };
    const actions = indexCatalog([entry(lever, "MXLR"), entry(sako, "TRG M10"), entry("MXLR loop lever", "MXLR loop"), entry("Sako TRG M10 .338 LM bolt assembly", "TRG bolt")]);
    const found = (reference: string) => matchItemReference(actions, reference, { typesOf: (item) => parts[item.name] });
    expect(found("MXLR lever")).toMatchObject({ status: "found", item: { name: "MXLR loop lever" } });
    expect(found("Sako TRG M10 .338 LM bolt")).toMatchObject({ status: "found", item: { name: "Sako TRG M10 .338 LM bolt assembly" } });
    for (const reference of ["MXLR", "MXLR lever-action rifle", "MXLR lever action", "lever gun", "lever-action rifle"]) expect(found(reference), reference).toMatchObject({ status: "found", item: { name: lever } });
    for (const reference of ["TRG M10 bolt action", "bolt rifle", ".338 bolt-action sniper rifle"]) expect(found(reference), reference).toMatchObject({ status: "found", item: { name: sako } });
  });

  it("finds an item however its calibre is written, and one whose name starts with an article", () => {
    expect(match("9 x 18 mm PM PS")).toMatchObject({ status: "found", item: { name: "9x18mm PM PS gs PPO" } });
    expect(match("any M32 headset")).toMatchObject({ status: "found", item: { name: "OPSMEN Earmor M32 headset" } });
    const magazines = indexCatalog([entry("The Ninth Circle Issue #14", "Ninth"), entry("Ninth Dawn patch", "Patch")]);
    expect(matchItemReference(magazines, "The Ninth")).toMatchObject({ status: "found", item: { name: "The Ninth Circle Issue #14" } });
  });

  it("says what it assumed, and nothing when the reference is the short name spaced differently", () => {
    expect(match("SCAR-H")).toMatchObject({ assumed: 'Read "SCAR-H" as the weapon FN SCAR-H 7.62x51 assault rifle, not FN SCAR-H X-17 7.62x51 assault rifle.' });
    expect(match("SR 25")).toMatchObject({ status: "found", matchedBy: "shortName" });
    expect(match("SR 25")).not.toHaveProperty("assumed");
  });
});

describe("rounds and parts by calibre and model number", () => {
  const entry = (name: string): CatalogEntry => [name, name, null, null, null] as unknown as CatalogEntry;
  const index = indexCatalog(
    [
      "5.56x45mm M855", "5.56x45mm M856", "5.45x39mm BS gs", "7.62x39mm PS gzh", "9x21mm PS gzh", "12.7x55mm PS12", "12/70 lead slug", "20/70 Star slug",
      "Howa 30mm ring scope mount", "M870 12ga 7-shell magazine", "Glock 9x19 17-round magazine", "UZI 9x19 20-round magazine", "PM 9x18PM 8-round magazine", "HK G36 5.56x45 228mm barrel", "HK G36 5.56x45 318mm barrel", "UZI 9x19 409mm barrel", "UZI 9x19 barrel retaining nut", "Mk47 409mm barrel", "AR-10 AWC PSR 7.62x51 muzzle brake", 'AK-74 "Saiga 545" 5.45x39 10-round magazine',
      "M45A1 Novak Lomount rear sight", "M4A1 front sight with gas block", "HK G36 sight mount", "Aimpoint CompM4/PRO LRP mount", "VPO-209 wooden stock", "M870 SPS polymer stock",
    ].map(entry)
  );
  const found = (reference: string) => {
    const match = matchItemReference(index, reference);
    return match.status === "found" ? match.item.name : match.status;
  };

  it.each([
    ["5.56x45mm M855", ["5.56mm M855", "5.56 mm M855", "5.56 M855", "556 M855", "the 5.56 mm M855", "5.56x 45 M855"]],
    ["5.45x39mm BS gs", ["5.45mm BS", "5.45 mm BS", "545 BS"]],
    ["12.7x55mm PS12", ["12.7mm PS12", "12.7 mm PS12", "127 PS12"]],
    // Before: "9mm" is in "7.62x39mm", and "762 PS" in the brake's "PSR 7.62x51".
    ["9x21mm PS gzh", ["9mm PS", "9 mm PS gzh"]],
    ["7.62x39mm PS gzh", ["762 PS", "7.62mm PS"]],
    ["12/70 lead slug", ["12ga slug", "12 gauge slug", "12-gauge lead slug"]],
    ["20/70 Star slug", ["20 ga slug"]],
    // The words as they are come first.
    ["Howa 30mm ring scope mount", ["30mm mount", "30 mm mount"]],
    ["M870 12ga 7-shell magazine", ["12ga magazine", "12 gauge magazine"]],
    ['AK-74 "Saiga 545" 5.45x39 10-round magazine', ["545 magazine"]],
  ])("finds %s by its calibre however it is written", (name, references) => {
    for (const reference of references) expect(found(reference), reference).toBe(name);
  });

  it("reads a part's calibre in full when only one fits, and asks when several do", () => {
    for (const reference of ["UZI 9mm magazine", "UZI 9 mm magazine", "9mm 20-round magazine"]) expect(found(reference), reference).toBe("UZI 9x19 20-round magazine");
    expect(found("G36 5.56 mm 228 mm barrel")).toBe("HK G36 5.56x45 228mm barrel");
    expect(found("G36 5.56mm 228mm barrel")).toBe("HK G36 5.56x45 228mm barrel");
    // Before: the Mk47's, with "9mm" in its "409mm".
    expect(found("9mm 409mm barrel")).toBe("UZI 9x19 409mm barrel");
    expect(found("UZI 9mm barrel")).toBe("UZI 9x19 409mm barrel");
    // PM's are 9x18PM, the others 9x19.
    expect(found("9mm magazine")).toBe("ambiguous");
  });

  it("doesn't find a model number inside a longer one", () => {
    // Before: the M45A1's sight, the G36's mount and the VPO-209's stock.
    expect(found("the M4 sight")).toBe("M4A1 front sight with gas block");
    expect(found("G3 mount")).toBe("none");
    expect(found("M4 mount")).toBe("none");
    expect(found("VPO-20 stock")).toBe("none");
    expect(found("G36 mount")).toBe("HK G36 sight mount");
    expect(found("870 stock")).toBe("M870 SPS polymer stock");
    expect(found("CompM4 mount")).toBe("Aimpoint CompM4/PRO LRP mount");
  });
});

describe("weapons near a name that is none", () => {
  const near = (reference: string) => weaponsNear(weapons, reference).map((weapon) => weapon.shortName);

  it("reads the words that do name a weapon, the most of them first", () => {
    expect(near("suppressed M4")).toEqual(["M4A1"]);
    expect(near("Desert Tech MDR meta")).toEqual(["MDR", "MDR"]);
    expect(near("MP5SD")).toEqual(["MP5"]);
  });

  it("is empty for a name it can read, and for one nothing is like", () => {
    expect(near("M4A1")).toEqual([]);
    expect(near("Galil")).toEqual([]);
    expect(near("M249")).toEqual([]);
  });

  it("reads AR as the class only where every candidate is a weapon", () => {
    expect(matchWeapon(weapons, "AR")).toBeNull();
    expect(weaponsDescribed(weapons, "AR").every((weapon) => weapon.name.includes("assault rifle"))).toBe(true);
    expect(weaponsDescribed(weapons, "AR").length).toBeGreaterThan(1);
  });

  it("knows the Krinkov", () => {
    expect(matchWeapon(weapons, "Krinkov")).toMatchObject({ status: "found", weapon: { shortName: "AKS-74U" } });
  });
});
