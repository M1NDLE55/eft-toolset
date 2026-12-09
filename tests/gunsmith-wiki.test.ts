// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WeaponBuildObjective } from "@/app/lib/api/tarkov-server";
import { solveGunsmith, type GunsmithContext } from "@/app/lib/builds/gunsmith";
import {
  assembleWikiBuild,
  listForWeapon,
  matchWikiPart,
  parseGunsmithWikiPage,
  partSource,
  readGunsmithWiki,
  resolveGunsmithBuild,
  type WikiShoppingList,
  type WikiShoppingRow,
} from "@/app/lib/builds/gunsmith-wiki";
import type { PartLookup } from "@/app/lib/builds/resolve";
import type { BuildItemData, BuildNode } from "@/app/lib/types/gunBuilder";
import { setWikiSnapshotDirectory, type WikiPageRecord } from "@/app/lib/wiki/snapshot";

const PAGES = join(process.cwd(), "data/wiki/pages");
const files = readdirSync(PAGES).filter((file) => /^gunsmith-.*\.json$/.test(file)).sort();
const page = (file: string) => JSON.parse(readFileSync(join(PAGES, `${file}.json`), "utf8")) as WikiPageRecord;
const parsed = (file: string) => parseGunsmithWikiPage(page(file));
const row = (file: string, name: string, list = 0) => parsed(file).lists[list].rows.find((entry) => entry.name === name)!;

describe("Gunsmith wiki pages", () => {
  it("parses a shopping list and notes from every Gunsmith page", () => {
    expect(files).toHaveLength(26);
    let lists = 0;
    for (const file of files) {
      const result = parseGunsmithWikiPage(JSON.parse(readFileSync(join(PAGES, file), "utf8")) as WikiPageRecord);
      expect(result.lists.length, file).toBeGreaterThan(0);
      expect(result.notes.length, file).toBeGreaterThan(0);
      lists += result.lists.length;
      for (const list of result.lists) {
        expect(list.rows.length, file).toBeGreaterThan(0);
        for (const entry of list.rows) {
          expect(entry.name, file).toMatch(/\w/);
          // No trader names or loyalty levels left run together.
          expect(entry.soldBy, `${file}: ${entry.name}`).not.toMatch(/[a-z][A-Z]/);
          expect(entry.loyaltyLevel, `${file}: ${entry.name}`).not.toMatch(/[^\s;]LL\d/);
          expect(entry.offers.length, `${file}: ${entry.name}`).toBe(entry.soldBy.split(" / ").length);
          if (entry.soldBy !== "Loot Only") {
            for (const offer of entry.offers) expect(offer.loyaltyLevel, `${file}: ${entry.name}`).toMatch(/^LL\d/);
          }
        }
      }
      for (const note of result.notes) {
        expect(note, file).not.toMatch(/\||Shopping List|Shop\. List|Inspect View|Modding Screen|^Notes?:?$/);
        expect(note, file).not.toMatch(/^\s|^-/);
      }
    }
    // One list per weapon: Part 8 has two weapons and Part 12 three.
    expect(lists).toBe(29);
  });

  it("cleans trader names and loyalty levels the wiki's table ran together", () => {
    expect(row("gunsmith-master-part-1", "HK 416 5.56x45 11 inch barrel")).toMatchObject({
      soldBy: "Peacekeeper / Mechanic",
      loyaltyLevel: "LL2 (Barter) / LL3",
      offers: [
        { trader: "Peacekeeper", loyaltyLevel: "LL2 (Barter)" },
        { trader: "Mechanic", loyaltyLevel: "LL3" },
      ],
    });
    expect(row("gunsmith-master-part-1", "HK 416 Midwest Industries 9 inch M-LOK handguard")).toMatchObject({
      soldBy: "Peacekeeper",
      loyaltyLevel: "LL2 (Barter); LL3",
    });
    expect(row("gunsmith-master-part-1", "EOTech EXPS3-0 holographic sight (Tan)").offers).toEqual([
      { trader: "Mechanic", loyaltyLevel: "LL4" },
      { trader: "Ref", loyaltyLevel: "LL3" },
    ]);
    expect(row("gunsmith-ak-105", "AK-74 5.45x39 6L31 60-round magazine").offers).toEqual([
      { trader: "Prapor", loyaltyLevel: "LL2 (Barter) after The Punisher - Part 2; LL4" },
      { trader: "Ref", loyaltyLevel: "LL3" },
    ]);
    expect(row("gunsmith-hk-mp5", "HK MP5 9x19 X Products X-5 50-round drum magazine")).toMatchObject({
      soldBy: "Mechanic / Peacekeeper / Ref",
      loyaltyLevel: "LL2 (Barter) / LL2 (Barter) / LL2",
    });
    expect(row("gunsmith-m4a1", "AR-15 5.56x45 10.3 inch barrel").offers).toEqual([
      { trader: "Peacekeeper", loyaltyLevel: "LL2 (Barter); LL3" },
      { trader: "Mechanic", loyaltyLevel: "LL2 (Barter)" },
    ]);
    expect(row("gunsmith-master-part-9", "KAC QDSS NT4 5.56x45 sound suppressor (FDE)")).toMatchObject({
      soldBy: "Loot Only",
      loyaltyLevel: "",
    });
    expect(partSource("SkierMechanic", "LL3LL3")).toMatchObject({ soldBy: "Skier / Mechanic", loyaltyLevel: "LL3 / LL3" });
  });

  it("reads the Attachment column whether or not the table has an Icon column", () => {
    expect(row("gunsmith-akm", "AK 7.62x39 Magpul PMAG 30 GEN M3 30-round magazine (Black)")).toMatchObject({
      iconName: "AK 7.62x39 Magpul PMAG 30 GEN M3 30-round magazine",
      soldBy: "Peacekeeper",
      loyaltyLevel: "LL2",
    });
    expect(row("gunsmith-mp-133", "NcSTAR Tactical Blue Laser").iconName).toBeNull();
  });

  it("splits multi-weapon tasks into one list per weapon", () => {
    const part12 = parsed("gunsmith-master-part-12");
    expect(part12.lists.map((list) => [list.label, list.rows.length])).toEqual([
      ["PP-19-01", 14],
      ["T-5000M", 5],
      ["Glock 17", 5],
    ]);
    expect(part12.lists[2].rows.map((entry) => entry.name)).toContain("Glock 9x19 Magpul PMAG GL9 21-round magazine");
    const part8 = parsed("gunsmith-master-part-8");
    expect(part8.lists.map((list) => list.label)).toEqual(["M700", "M1911"]);
    expect(part8.lists[1].rows[0].name).toBe("M1911 Pachmayr American Legend Grip #423");
    expect(parsed("gunsmith-master-part-1").lists.map((list) => [list.label, list.rows.length])).toEqual([[null, 13]]);
  });

  it("keeps the wiki's \"only need one of the below\" groups", () => {
    const rows = parsed("gunsmith-as-val").lists[0].rows;
    const groups = new Map<string | null, string[]>();
    for (const entry of rows) groups.set(entry.alternativeGroup, [...(groups.get(entry.alternativeGroup) ?? []), entry.name]);
    expect(groups.get("Magazines - You only need one of the below")).toEqual([
      "VSS/VAL 9x39 SR3M.130 30-round magazine",
      "VSS/VAL 9x39 30-round magazine",
    ]);
    expect(groups.get("Tactical device mounts - You only need one of the below")).toEqual([
      "VSS/VAL Zenit B-3 ring mount",
      "VSS/VAL Zenit B-3 mount combo",
      "VSS/VAL TOZ 6P29M mount",
    ]);
    expect(groups.get(null)).toHaveLength(5);
  });

  it("keeps the notes as clean bullets, nested ones folded into their parent", () => {
    expect(parsed("gunsmith-master-part-1").notes).toEqual([
      "This build is based on a standard HK 416A5 (Black) from Peacekeeper LL3. It can only be purchased after completing Weapons Circulation. The green brown variant can not be used.",
      "Make sure that the chamber is empty, otherwise the gun will be too heavy.",
      "The quest check mark is not consistent even when all requirements are met, it not being present doesn't mean the gun can't be handed over.",
    ]);
    expect(parsed("gunsmith-aks-74u").notes).toContain("The stock has to be folded.");
    expect(parsed("gunsmith-master-part-2").notes).toContain("The magazine needs to be removed.");
    expect(parsed("gunsmith-master-part-13").notes).toContain("The bipod has to be taken off");
    // Notes written straight under "Build" rather than their own heading.
    expect(parsed("gunsmith-master-part-4").notes[0]).toBe("This build is based on a standard AK-102 from Mechanic LL3.");
    // A blank line between bullets.
    expect(parsed("gunsmith-op-sks").notes).toHaveLength(2);
    // "Note:" lines under the specifications.
    expect(parsed("gunsmith-ak-105").notes[0]).toBe("Despite the quest specifying a 8 slot build, 10 slots are currently accepted.");
    expect(parsed("gunsmith-master-part-11").notes[0]).toBe("Despite the quest specifying a CMMG Mk3 handguard, any is currently accepted.");
  });

  describe("through the bundled snapshot", () => {
    afterEach(() => setWikiSnapshotDirectory(null));

    it("reads a task's page with its credited pictures and what the credit needs", async () => {
      setWikiSnapshotDirectory(null);
      const wiki = await readGunsmithWiki({ wikiLink: "https://escapefromtarkov.fandom.com/wiki/Gunsmith_Master_-_Part_12", name: "Gunsmith Master - Part 12" });
      expect(wiki).toMatchObject({ title: "Gunsmith Master - Part 12", url: expect.stringContaining("Gunsmith_Master_-_Part_12") });
      expect(wiki!.snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(wiki!.lastEdited).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(wiki!.lists).toHaveLength(3);
      expect(wiki!.images.map((image) => image.file)).toContain("GunsmithOFGlock_17Inspect.png");
      expect(wiki!.images.every((image) => image.filePage.startsWith("https://"))).toBe(true);
      expect(await readGunsmithWiki({ wikiLink: null, name: "Not a quest at all" })).toBeNull();
    });
  });
});

// --- Assembling builds on a made-up rifle ---

function slot(id: string, nameId: string, allowed: string[], required = false) {
  return { id, name: id, nameId, required, allowedItemIds: allowed };
}

function part(id: string, overrides: Partial<BuildItemData> = {}): BuildItemData {
  return {
    id,
    name: id,
    shortName: id,
    gridImageLink: null,
    weight: 0.1,
    traderPriceRUB: 1_000,
    fleaPriceRUB: null,
    ergonomics: 0,
    recoilModifier: 0,
    recoilVertical: null,
    recoilHorizontal: null,
    isWeapon: false,
    conflictingItemIds: [],
    conflictingSlotIds: [],
    slots: [],
    ...overrides,
  };
}

const MAGS = ["mag-30", "mag-60-light", "mag-60-heavy", "mag-100"];
const items = [
  part("rifle", {
    name: "Test Rifle 5.56x45 assault rifle",
    shortName: "TR",
    isWeapon: true,
    weight: 2.5,
    ergonomics: 40,
    recoilVertical: 100,
    recoilHorizontal: 200,
    slots: [
      slot("barrel", "mod_barrel", ["barrel-14", "barrel-11"], true),
      slot("hg", "mod_handguard", ["quad-rail", "mlok-hg"]),
      slot("mag", "mod_magazine", MAGS),
      slot("bipod", "mod_bipod", ["bipod"]),
    ],
  }),
  part("barrel-14", { weight: 0.6, slots: [slot("b14-muzzle", "mod_muzzle", ["a2-hider", "sf3p"])] }),
  part("barrel-11", { name: "HK 416 5.56x45 11 inch barrel", weight: 0.4, slots: [slot("b11-muzzle", "mod_muzzle", ["a2-hider", "sf3p"])] }),
  part("a2-hider", { weight: 0.05 }),
  part("sf3p", { name: "AR-15 SureFire SF3P 5.56x45 flash hider", slots: [slot("sf3p-muzzle", "mod_muzzle", ["rc2"])] }),
  part("rc2", { name: "SureFire SOCOM556-RC2 5.56x45 sound suppressor", weight: 0.5, recoilModifier: -0.1 }),
  part("quad-rail", { weight: 0.4, slots: [slot("qr-tac", "mod_tactical", ["laser"])] }),
  part("laser", {}),
  part("mlok-hg", {
    name: "HK 416 Midwest Industries 9 inch M-LOK handguard",
    weight: 0.2,
    ergonomics: 5,
    slots: [slot("hg-mlok", "mod_mount_000", ["rail-41"]), slot("hg-top", "mod_scope", ["eotech"])],
  }),
  part("rail-41", { name: "Magpul M-LOK 4.1 inch rail", weight: 0.05, slots: [slot("rail-fg", "mod_foregrip", ["rvg"])] }),
  part("rvg", { name: "Magpul RVG foregrip (FDE)", weight: 0.05, ergonomics: 3 }),
  part("eotech", { name: "EOTech EXPS3-0 holographic sight (Tan)", weight: 0.3, sight: "optic", sightingRange: 300 }),
  part("mag-30", { capacity: 30 }),
  part("mag-60-light", { name: "Light 60-round magazine", capacity: 60, weight: 0.3, traderPriceRUB: 30_000 }),
  part("mag-60-heavy", { name: "Heavy 60-round magazine", capacity: 60, weight: 0.9, traderPriceRUB: 10_000 }),
  part("mag-100", { name: "100-round magazine", capacity: 100, weight: 1.5, traderPriceRUB: 20_000 }),
  part("bipod", { weight: 0.6 }),
  part("pmag-black", { name: "AK 7.62x39 Magpul PMAG 30 GEN M3 30-round magazine" }),
  part("big-stick", { name: 'Glock 9x19 "Big Stick" 33-round magazine' }),
  part("grip-423", { name: "M1911 Pachmayr American Legend Grip #423" }),
];
const lookup: PartLookup = new Map(items.map((item) => [item.id, item]));
const context: GunsmithContext = { lookup, sources: { traders: true, flea: true }, inCategory: () => false, preset: null };
const preset: BuildNode = {
  itemId: "rifle",
  slots: {
    barrel: { itemId: "barrel-14", slots: { "b14-muzzle": { itemId: "a2-hider", slots: {} } } },
    hg: { itemId: "quad-rail", slots: { "qr-tac": { itemId: "laser", slots: {} } } },
    mag: { itemId: "mag-30", slots: {} },
    bipod: { itemId: "bipod", slots: {} },
  },
};
const objective: WeaponBuildObjective = {
  weaponId: "rifle",
  containsAll: ["rc2"],
  containsCategory: [],
  requirements: [
    { name: "magazineCapacity", compareMethod: ">=", value: 60 },
    { name: "weight", compareMethod: "<=", value: 4.5 },
    { name: "effectiveDistance", compareMethod: ">=", value: 300 },
  ],
};

function wikiRow(name: string, overrides: Partial<WikiShoppingRow> = {}): WikiShoppingRow {
  return { name, iconName: null, ...partSource("Peacekeeper", "LL3"), alternativeGroup: null, ...overrides };
}

const PART_1_STYLE: WikiShoppingList = {
  label: null,
  rows: [
    // Listed before the barrel it hangs from: the order the list gives doesn't matter.
    wikiRow("AR-15 SureFire SF3P 5.56x45 flash hider", partSource("Mechanic", "LL2")),
    wikiRow("SureFire SOCOM556-RC2 5.56x45 sound suppressor"),
    wikiRow("hk 416 5.56X45 11-inch barrel", partSource("PeacekeeperMechanic", "LL2 (Barter)LL3")),
    wikiRow("Magpul RVG foregrip (FDE)"),
    wikiRow("Magpul M-LOK 4.1 inch rail"),
    wikiRow("HK 416 Midwest Industries 9 inch M-LOK handguard"),
    wikiRow("EOTech EXPS3-0 holographic sight (Tan)"),
    // Three magazines for one slot, with no "only need one" heading (like Gunsmith - M4A1).
    wikiRow("Heavy 60-round magazine"),
    wikiRow("100-round magazine"),
    wikiRow("Light 60-round magazine"),
  ],
};

describe("assembling the wiki's build", () => {
  it("matches names whatever their case, punctuation, quotes or colour note", () => {
    expect(matchWikiPart({ name: "AK 7.62x39 Magpul PMAG 30 GEN M3 30-round magazine (Black)", iconName: null }, lookup, null)).toBe("pmag-black");
    expect(matchWikiPart({ name: "Glock 9x19 “Big Stick” 33-round magazine", iconName: null }, lookup, null)).toBe("big-stick");
    expect(matchWikiPart({ name: "M1911 Pachmayr American Legend Grip 423", iconName: null }, lookup, null)).toBe("grip-423");
    expect(matchWikiPart({ name: "Something else (Black)", iconName: "magpul rvg foregrip (fde)" }, lookup, null)).toBe("rvg");
    expect(matchWikiPart({ name: "No such part", iconName: null }, lookup, null)).toBeNull();
  });

  it("replaces the preset's barrel and handguard, carrying their parts over, and picks the magazine that passes", () => {
    const build = assembleWikiBuild(PART_1_STYLE, objective, preset, context)!;
    expect(build.unmatched).toEqual([]);
    expect(build.unplaced).toEqual([]);
    expect(build.root.slots.barrel).toEqual({
      itemId: "barrel-11",
      slots: { "b11-muzzle": { itemId: "sf3p", slots: { "sf3p-muzzle": { itemId: "rc2", slots: {} } } } },
    });
    expect(build.root.slots.hg).toEqual({
      itemId: "mlok-hg",
      slots: {
        "hg-mlok": { itemId: "rail-41", slots: { "rail-fg": { itemId: "rvg", slots: {} } } },
        "hg-top": { itemId: "eotech", slots: {} },
      },
    });
    // The cheaper heavy magazine and the 100-rounder are over the weight limit with everything else.
    expect(build.root.slots.mag).toEqual({ itemId: "mag-60-light", slots: {} });
    // The preset's bipod isn't on the list and puts the rifle over the weight limit.
    expect(build.root.slots.bipod).toBeUndefined();
    expect(build.check.passes).toBe(true);
    expect(build.partSources["barrel-11"]).toEqual({
      soldBy: "Peacekeeper / Mechanic",
      loyaltyLevel: "LL2 (Barter) / LL3",
      offers: [
        { trader: "Peacekeeper", loyaltyLevel: "LL2 (Barter)" },
        { trader: "Mechanic", loyaltyLevel: "LL3" },
      ],
    });
    expect(Object.keys(build.partSources)).toHaveLength(10);
  });

  it("chooses one part from each \"only need one\" group, the cheapest that passes", () => {
    const list: WikiShoppingList = {
      label: null,
      rows: [
        ...PART_1_STYLE.rows.slice(0, 7),
        wikiRow("100-round magazine", { alternativeGroup: "Magazines" }),
        wikiRow("Light 60-round magazine", { alternativeGroup: "Magazines" }),
      ],
    };
    const loose = { ...objective, requirements: objective.requirements.filter((rule) => rule.name !== "weight") };
    // Without the weight limit both pass, and the 100-rounder is cheaper.
    expect(assembleWikiBuild(list, loose, preset, context)!.root.slots.mag.itemId).toBe("mag-100");
    expect(assembleWikiBuild(list, objective, preset, context)!.root.slots.mag.itemId).toBe("mag-60-light");
  });

  it("builds on the bare weapon when there's no preset", () => {
    const build = assembleWikiBuild(PART_1_STYLE, objective, null, context)!;
    expect(build.check.passes).toBe(true);
    expect(build.root.slots.barrel.itemId).toBe("barrel-11");
  });

  it("picks each weapon's list by its caption, else by which list's parts fit", () => {
    const glock = part("glock", { name: "Glock 17 9x19 pistol", shortName: "Glock 17", isWeapon: true });
    const lists: WikiShoppingList[] = [
      { label: "PP-19-01", rows: [wikiRow("Magpul RVG foregrip (FDE)")] },
      { label: "Glock 17", rows: [wikiRow("No such part")] },
    ];
    expect(listForWeapon(lists, glock, lookup)).toBe(lists[1]);
    const unlabelled: WikiShoppingList[] = [
      { label: "Other gun", rows: [wikiRow("Big Stick")] },
      { label: "Something", rows: [wikiRow("Light 60-round magazine"), wikiRow("Magpul RVG foregrip (FDE)")] },
    ];
    expect(listForWeapon(unlabelled, lookup.get("rifle")!, lookup)).toBe(unlabelled[1]);
  });
});

describe("choosing between the wiki's build and the optimiser's", () => {
  it("uses the wiki's build when it passes, without running the optimiser", async () => {
    const solve = vi.fn(() => solveGunsmith(objective, preset, context));
    const result = await resolveGunsmithBuild(objective, preset, context, PART_1_STYLE, solve);
    expect(result.source).toBe("wiki");
    expect(result.build?.slots.barrel.itemId).toBe("barrel-11");
    expect(solve).not.toHaveBeenCalled();
    // The start is still the preset with the required parts, as the optimiser would start.
    expect(JSON.stringify(result.start)).toContain("rc2");
    expect(result.start.slots.hg.itemId).toBe("quad-rail");
  });

  it("falls back to the optimiser when the wiki's build misses a requirement", async () => {
    // The wiki's list has no magazine big enough: patch drift, or a list for another task's spec.
    const list: WikiShoppingList = { label: null, rows: PART_1_STYLE.rows.slice(0, 7) };
    const wiki = assembleWikiBuild(list, objective, preset, context)!;
    expect(wiki.check.passes).toBe(false);
    const result = await resolveGunsmithBuild(objective, preset, context, list, () => solveGunsmith(objective, preset, context));
    expect(result.source).toBe("optimizer");
    expect(result.check.passes).toBe(true);
    expect(result.wiki?.partSources["barrel-11"]).toBeDefined();
  });

  it("falls back to the optimiser when there's no wiki list", async () => {
    const result = await resolveGunsmithBuild(objective, preset, context, null, () => solveGunsmith(objective, preset, context));
    expect(result.source).toBe("optimizer");
    expect(result.wiki).toBeNull();
  });

  it("keeps the closer attempt when neither passes", async () => {
    const impossible: WeaponBuildObjective = {
      ...objective,
      requirements: [...objective.requirements, { name: "ergonomics", compareMethod: ">=", value: 500 }],
    };
    const result = await resolveGunsmithBuild(impossible, preset, context, PART_1_STYLE, async () => ({
      start: preset,
      build: null,
      goal: null,
      check: { checks: [], missingParts: ["rc2"], missingCategories: [], passes: false, stats: null as never },
      unplaced: ["rc2"],
    }));
    expect(result.build).toBeNull();
    expect(result.source).toBeNull();
    // The wiki's attempt misses only the ergonomics; the optimiser's lacks a required part.
    expect(result.start.slots.barrel.itemId).toBe("barrel-11");
    expect(result.check.checks.find((check) => check.name === "ergonomics")?.status).toBe("fail");
  });
});
