import { describe, expect, it } from "vitest";
import type { CatalogEntry } from "@/app/lib/cache/types";
import { indexCatalog, matchItemReference, resolveItemReference } from "@/app/lib/search/item-reference";

const entry = (name: string, shortName: string | null, slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-")): CatalogEntry => [
  `id-${slug}`,
  name,
  shortName,
  null,
  slug,
];

const index = indexCatalog([
  entry("Physical Bitcoin", "0.2BTC"),
  entry("Left half of a Physical Bitcoin", "BTC"),
  entry("Right half of a Physical Bitcoin", "BTC"),
  entry("TerraGroup Labs keycard (Red)", "Red"),
  entry("26x75mm flare cartridge (Red)", "Red"),
  entry("RSP-30 reactive signal cartridge (Red)", "Red"),
  entry("Reprogrammed keycard for A.P.'s apartment lock (Red)", "A.P. Red"),
  entry("5.56x45mm M855", "M855"),
  entry("5.56x45mm M855 ammo pack (50 pcs)", "M855"),
  entry("5.56x45mm M855A1", "M855A1"),
  entry("7.62x39mm PS gzh", "PS"),
  entry("5.45x39mm PS gs", "PS"),
  entry("5.45x39mm PS gs ammo pack (30 pcs)", "PS"),
  entry("Graphics card", "GPU"),
  entry("LEDX Skin Transilluminator", "LEDX"),
  entry("Injector case", "Injectors"),
  entry("Morphine injector", "Morphine"),
]);

describe("item reference matching", () => {
  it("resolves ids, slugs, names, unique short names, and item URLs exactly", () => {
    expect(matchItemReference(index, "id-graphics-card")).toMatchObject({ status: "found", matchedBy: "id" });
    expect(matchItemReference(index, "graphics-card")).toMatchObject({ status: "found", matchedBy: "slug" });
    expect(matchItemReference(index, "physical bitcoin")).toMatchObject({ status: "found", matchedBy: "name" });
    expect(matchItemReference(index, "ledx")).toMatchObject({
      status: "found",
      matchedBy: "shortName",
      item: { name: "LEDX Skin Transilluminator" },
    });
    expect(matchItemReference(index, "https://example.com/item/graphics-card?x=1")).toMatchObject({ matchedBy: "slug" });
  });

  it("resolves a shared short name to the item its holders are parts or packs of, and says so", () => {
    const btc = matchItemReference(index, "btc");
    expect(btc).toMatchObject({ status: "found", matchedBy: "search", item: { name: "Physical Bitcoin" } });
    expect(btc.status === "found" && btc.assumed).toMatch(/Left half of a Physical Bitcoin.*chose Physical Bitcoin/);
    expect(matchItemReference(index, "m855")).toMatchObject({
      status: "found",
      matchedBy: "shortName",
      item: { name: "5.56x45mm M855" },
      assumed: expect.stringContaining("ammo pack"),
    });
    expect(matchItemReference(index, "bitcoin")).toMatchObject({ status: "found", item: { name: "Physical Bitcoin" } });
  });

  it("declines to pick between unrelated items that share a short name or tie on one word", () => {
    expect(matchItemReference(index, "red")).toEqual({
      status: "ambiguous",
      candidates: ["TerraGroup Labs keycard (Red)", "26x75mm flare cartridge (Red)", "RSP-30 reactive signal cartridge (Red)"],
    });
    expect(matchItemReference(index, "ps")).toEqual({
      status: "ambiguous",
      // The round with ammo packs heads a family, so it comes first.
      candidates: ["5.45x39mm PS gs", "7.62x39mm PS gzh"],
    });
    // One word found inside many distinct items names none of them.
    const injectors = indexCatalog(
      ["Injector case", "Morphine injector", "Meldonin injector", "Adrenaline injector"].map((name) => entry(name, null))
    );
    expect(matchItemReference(injectors, "injector")).toMatchObject({ status: "ambiguous", candidates: expect.arrayContaining(["Injector case"]) });
    expect(matchItemReference(injectors, "morphine")).toMatchObject({ status: "found", item: { name: "Morphine injector" } });
    // Even when one of them ranks higher by starting with the word.
    const folders = indexCatalog(
      ["Folder with intelligence on Norvinsk region facilities", "Intelligence folder", "Decrypted intelligence folder"].map(
        (name) => entry(name, null)
      )
    );
    expect(matchItemReference(folders, "folder")).toEqual({
      status: "ambiguous",
      candidates: ["Folder with intelligence on Norvinsk region facilities", "Intelligence folder"],
    });
    // A word that is a whole word of one match and only inside a longer word of the others names that one.
    const guns = indexCatalog(
      ["HK UMP .45 ACP submachine gun", "MP-133 12ga pump-action shotgun", "Remington Model 870 12ga pump-action shotgun"].map(
        (name) => entry(name, null)
      )
    );
    expect(matchItemReference(guns, "ump")).toMatchObject({ status: "found", matchedBy: "search", item: { name: "HK UMP .45 ACP submachine gun" } });
    expect(matchItemReference(folders, "norvinsk")).toMatchObject({ status: "found", item: { name: expect.stringMatching(/^Folder/) } });
    // Several words narrow it down: take the best-ranked match and list the rest.
    expect(matchItemReference(index, "red keycard")).toMatchObject({
      status: "found",
      matchedBy: "search",
      item: { name: "TerraGroup Labs keycard (Red)" },
      alternatives: ["Reprogrammed keycard for A.P.'s apartment lock (Red)"],
    });
    // The compatibility wrapper still returns one item for older callers.
    expect(resolveItemReference(index, "red")).toMatchObject({ matchedBy: "search", item: { name: "TerraGroup Labs keycard (Red)" } });
  });

  it("resolves a short name a weapon shares only with its own parts to the weapon, given item types", () => {
    // As in tarkov.dev: the game gives many parts their weapon's short name.
    const types: Record<string, string[]> = {
      "Kalashnikov AK-74 5.45x39 assault rifle": ["gun", "wearable"],
      "AK-74 5.45x39 muzzle brake": ["mods"],
      "Colt M4A1 5.56x45 assault rifle": ["gun", "wearable"],
      "M4A1 5.56x45 upper receiver": ["mods"],
      "M4A1 front sight with gas block": ["mods"],
      "Desert Tech MDR 5.56x45 assault rifle": ["gun"],
      "Desert Tech MDR 7.62x51 assault rifle": ["gun"],
      "MDR handguard (FDE)": ["mods"],
      // Signal cartridges are typed as guns too.
      "TerraGroup Labs keycard (Red)": ["keys"],
      "RSP-30 reactive signal cartridge (Red)": ["gun", "specialSlot"],
      "26x75mm flare cartridge (Red)": ["ammo"],
    };
    const weapons = indexCatalog([
      entry("AK-74 5.45x39 muzzle brake", "AK-74"),
      entry("Kalashnikov AK-74 5.45x39 assault rifle", "AK-74"),
      entry("Colt M4A1 5.56x45 assault rifle", "M4A1"),
      entry("M4A1 5.56x45 upper receiver", "M4A1"),
      entry("M4A1 front sight with gas block", "M4A1"),
      entry("Desert Tech MDR 5.56x45 assault rifle", "MDR"),
      entry("Desert Tech MDR 7.62x51 assault rifle", "MDR"),
      entry("MDR handguard (FDE)", "MDR"),
      entry("TerraGroup Labs keycard (Red)", "Red"),
      entry("RSP-30 reactive signal cartridge (Red)", "Red"),
      entry("26x75mm flare cartridge (Red)", "Red"),
    ]);
    const typesOf = (item: { name: string }) => types[item.name];
    // Without types, as before: the rifle and its muzzle brake are both candidates.
    expect(matchItemReference(weapons, "AK-74")).toMatchObject({ status: "ambiguous" });
    expect(matchItemReference(weapons, "AK-74", { typesOf })).toEqual({
      status: "found",
      item: expect.objectContaining({ name: "Kalashnikov AK-74 5.45x39 assault rifle" }),
      matchedBy: "shortName",
      alternatives: ["AK-74 5.45x39 muzzle brake"],
      assumed: '"AK-74" is also the short name of AK-74 5.45x39 muzzle brake; chose the weapon, Kalashnikov AK-74 5.45x39 assault rifle.',
    });
    expect(matchItemReference(weapons, "m4a1", { typesOf })).toMatchObject({
      status: "found",
      item: { name: "Colt M4A1 5.56x45 assault rifle" },
      assumed: expect.stringContaining("M4A1 5.56x45 upper receiver, M4A1 front sight with gas block; chose the weapon"),
    });
    // Two weapons share it: still the caller's choice.
    expect(matchItemReference(weapons, "MDR", { typesOf })).toMatchObject({ status: "ambiguous" });
    // Something other than a part shares it: a keycard and a flare aren't parts of the signal cartridge.
    expect(matchItemReference(weapons, "red", { typesOf })).toMatchObject({ status: "ambiguous" });
  });

  it("reads a short name written without its hyphens or spaces as that short name (\"AK74\" is the AK-74)", () => {
    const types: Record<string, string[]> = {
      "Kalashnikov AK-74 5.45x39 assault rifle": ["gun"],
      "AK-74 5.45x39 muzzle brake": ["mods"],
      "AK-74M CAA AKTS AK74 buffer tube": ["mods"],
      "Kalashnikov AKS-74U 5.45x39 assault rifle": ["gun"],
      "AKS-74U dust cover": ["mods"],
      "Kalashnikov AK-74M 5.45x39 assault rifle": ["gun"],
    };
    const weapons = indexCatalog([
      entry("AK-74 5.45x39 muzzle brake", "AK-74"),
      entry("Kalashnikov AK-74 5.45x39 assault rifle", "AK-74"),
      entry("AK-74M CAA AKTS AK74 buffer tube", "AKTS AK74"),
      entry("Kalashnikov AKS-74U 5.45x39 assault rifle", "AKS-74U"),
      entry("AKS-74U dust cover", "AKS-74U"),
      entry("Kalashnikov AK-74M 5.45x39 assault rifle", "AK-74M"),
      entry("Rechargeable battery", "Battery"),
      entry("Car battery", "Car bat."),
    ]);
    const typesOf = (item: { name: string }) => types[item.name];
    // Before, "AK74" was a word of a buffer tube's name and the rifle wasn't even a candidate.
    expect(matchItemReference(weapons, "AK74", { typesOf })).toMatchObject({ status: "found", item: { name: "Kalashnikov AK-74 5.45x39 assault rifle" }, matchedBy: "shortName" });
    expect(matchItemReference(weapons, "aks74u", { typesOf })).toMatchObject({ status: "found", item: { name: "Kalashnikov AKS-74U 5.45x39 assault rifle" } });
    expect(matchItemReference(weapons, "AK74M", { typesOf })).toMatchObject({ status: "found", item: { name: "Kalashnikov AK-74M 5.45x39 assault rifle" } });
    // One holder needs no item types.
    expect(matchItemReference(weapons, "Carbat")).toMatchObject({ status: "found", item: { name: "Car battery" }, matchedBy: "shortName" });
    // Spaced differently from its hyphen, it is the same short name.
    expect(matchItemReference(weapons, "AK 74", { typesOf })).toMatchObject({ status: "found", item: { name: "Kalashnikov AK-74 5.45x39 assault rifle" }, matchedBy: "shortName" });
  });

  it("keeps what a word names as written ahead of a short name that only has it without its separators", () => {
    const types: Record<string, string[]> = {
      "AKMS FAB Defense M4-AKMS P stock adapter": ["mods"],
      "AR-15 F1 Firearms Skeletonized Style 1 pistol grip": ["mods"],
    };
    const catalog = indexCatalog([
      entry("Transcript of conversation with Ms. A.", "Ms. A"),
      entry("MSA Sordin Supreme PRO-X/L active headset", "Sordin"),
      entry("MSA ACH TC-2001 MICH Series helmet", "TC-2001"),
      entry("Kalashnikov AKMS 7.62x39 assault rifle (AKMSP)", "AKMS NV"),
      entry("AKMS FAB Defense M4-AKMS P stock adapter", "AKMS P"),
      entry("F-1 hand grenade", "F-1"),
      entry("AR-15 F1 Firearms Skeletonized Style 1 pistol grip", "F1 St1"),
      entry("M.U.L.E. stimulant injector", "M.U.L.E."),
      entry("Sacred Amulet", "Amulet"),
    ]);
    const typesOf = (item: { name: string }) => types[item.name];
    for (const options of [{}, { typesOf }]) {
      const msa = matchItemReference(catalog, "MSA", options);
      expect(msa).toMatchObject({ status: "ambiguous" });
      // Still a candidate, but after everything made by MSA.
      expect(msa).toMatchObject({ candidates: [expect.stringMatching(/^MSA/), expect.stringMatching(/^MSA/), "Transcript of conversation with Ms. A."] });
      // Letters inside another item's word name nothing.
      expect(matchItemReference(catalog, "MULE", options)).toMatchObject({ status: "found", item: { name: "M.U.L.E. stimulant injector" } });
    }
    // The rifle has the word whole, and the only short name it could be is a part's.
    expect(matchItemReference(catalog, "AKMSP", { typesOf })).toMatchObject({ status: "found", item: { name: "Kalashnikov AKMS 7.62x39 assault rifle (AKMSP)" } });
    // A part made by "F1 Firearms" doesn't take the grenade's name.
    expect(matchItemReference(catalog, "F1", { typesOf })).toMatchObject({ status: "found", item: { name: "F-1 hand grenade" } });
    // Something else whose short name has the word leaves both to the caller.
    const masks = indexCatalog([
      entry("F-1 hand grenade", "F-1"),
      ...Array.from({ length: 9 }, (_, at) => entry(`DevTac Ronin Crown Plate (${at})`, "Ronin F1")),
    ]);
    expect(matchItemReference(masks, "F1", { typesOf })).toMatchObject({ status: "ambiguous", candidates: expect.arrayContaining(["F-1 hand grenade"]) });
  });

  it("asks between weapons that match equally, but takes one the others only add to", () => {
    const flares = ["Red", "Green", "Yellow", "Special Yellow"].map((colour) => `RSP-30 reactive signal cartridge (${colour})`);
    const catalog = indexCatalog([...flares.map((name, at) => entry(name, `Flare${at}`)), entry("RSP-30 signal poster (Red)", "Poster")]);
    const typesOf = (item: { name: string }) => (flares.includes(item.name) ? ["gun"] : []);
    // Before: the red one, the first of four.
    const any = matchItemReference(catalog, "RSP-30 reactive signal", { typesOf });
    expect(any).toMatchObject({ status: "ambiguous", candidates: expect.arrayContaining(flares.slice(0, 3)) });
    expect(matchItemReference(catalog, "RSP-30 reactive yellow", { typesOf })).toMatchObject({ status: "found", item: { name: flares[2] } });
  });

  it("takes the round over its ammo pack when the calibre starts with a dot", () => {
    const rounds = indexCatalog([
      entry(".366 TKM AP-M", "AP-M"),
      entry(".366 TKM AP-M ammo pack (20 pcs)", "AP-M"),
    ]);
    expect(matchItemReference(rounds, "AP-M")).toMatchObject({ status: "found", item: { name: ".366 TKM AP-M" } });
    expect(matchItemReference(rounds, "APM")).toMatchObject({ status: "found", item: { name: ".366 TKM AP-M" } });
  });

  it("offers those items too when just one other item has the word whole", () => {
    const parts = ["Gemtech SFN-57 5.7x28 sound suppressor", "FN Five-seveN MK2 pistol slide", "FN Five-seveN 5.7x28 20-round magazine"];
    const catalog = indexCatalog([entry(parts[0], "SFN-57"), entry(parts[1], "5-7"), entry(parts[2], "5-7"), entry("Bank key 1575", "1575")]);
    for (const options of [{}, { typesOf: (item: { name: string }) => (parts.includes(item.name) ? ["mods"] : []) }]) {
      expect(matchItemReference(catalog, "57", options)).toEqual({ status: "ambiguous", candidates: parts });
    }
  });

  it("offers every item whose short name a word is without its separators", () => {
    const catalog = indexCatalog([
      entry("AR-15 HK Slim Line buttstock (Black)", "Slim Line"),
      entry("AR-15 HK Slim Line buttstock (Tan)", "Slim Line"),
      ...Array.from({ length: 9 }, (_, at) => entry(`HK G3 Slimline handguard (${at})`, `G3 SL${at}`)),
      entry("M-2 Tactical Sword", "M-2"),
      entry("M-2 Tactical Sword (Black)", "M-2"),
      entry("Hermes RM2 case", "RM2"),
      entry("T-Shaped plug", "T Plug"),
      entry("Thread plug", "T-Plug"),
    ]);
    const slimline = matchItemReference(catalog, "Slimline");
    expect(slimline).toMatchObject({ status: "ambiguous", candidates: expect.arrayContaining(["AR-15 HK Slim Line buttstock (Black)", "AR-15 HK Slim Line buttstock (Tan)"]) });
    expect((slimline as { candidates: string[] }).candidates).toHaveLength(8);
    // A variant is the item it is one of, and letters inside "RM2" name nothing.
    expect(matchItemReference(catalog, "M2")).toMatchObject({ status: "found", item: { name: "M-2 Tactical Sword" } });
    expect(matchItemReference(catalog, "TPlug")).toEqual({ status: "ambiguous", candidates: ["T-Shaped plug", "Thread plug"] });
  });

  it("resolves one word of one weapon's short name to it when everything else that word matches is a part (\"FAMAS\")", () => {
    const famasParts = ["FAMAS folding bipod", "FAMAS G2 PGM rail", "FAMAS G2 cheek rest", "FAMAS PGMP upper assembly", "FAMAS G2 5.56x45 488mm barrel", "FAMAS G2 early-type upper assembly", "FAMAS G2 Ops Solutions bottom mount", "FAMAS RDS Vortex long suppressor mount", "FAMAS G2 5.56x45 flash hider"];
    const types: Record<string, string[]> = {
      "GIAT FAMAS G2 5.56x45 assault rifle": ["gun"],
      ...Object.fromEntries(famasParts.map((name) => [name, ["mods"]])),
      "SIG MCX-SPEAR 6.8x51 assault rifle": ["gun"],
      "MCX-SPEAR 6.8x51 13 inch barrel": ["mods"],
      "6.8x51mm SIG FMJ": ["ammo"],
      "Knight's Armament Company SR-25 7.62x51 marksman rifle": ["gun"],
      "AR-15 Griffin Armament M4SD-K 5.56x45 sound suppressor": ["mods"],
    };
    const catalog = indexCatalog([
      ...famasParts.map((name) => entry(name, name.split(" ").slice(0, 2).join(" "))),
      entry("GIAT FAMAS G2 5.56x45 assault rifle", "FAMAS G2"),
      entry("SIG MCX-SPEAR 6.8x51 assault rifle", "MCX-SPEAR"),
      entry("MCX-SPEAR 6.8x51 13 inch barrel", "13\" SPEAR"),
      entry("6.8x51mm SIG FMJ", "FMJ"),
      entry("Knight's Armament Company SR-25 7.62x51 marksman rifle", "SR-25"),
      entry("AR-15 Griffin Armament M4SD-K 5.56x45 sound suppressor", "M4SD-K"),
    ]);
    const typesOf = (item: { name: string }) => types[item.name];
    // Before, the rifle was the ninth match of eight candidates: the player's FAMAS wasn't offered.
    expect(matchItemReference(catalog, "FAMAS", { typesOf })).toEqual({
      status: "found",
      item: expect.objectContaining({ name: "GIAT FAMAS G2 5.56x45 assault rifle" }),
      matchedBy: "search",
      alternatives: expect.any(Array),
      assumed: 'Read "FAMAS" as the weapon GIAT FAMAS G2 5.56x45 assault rifle.',
    });
    // Without item types, as before.
    expect(matchItemReference(catalog, "FAMAS")).toMatchObject({ status: "ambiguous" });
    // It also matches something that isn't a part: ammo is "6.8x51" as much as the rifle is.
    expect(matchItemReference(catalog, "6.8x51", { typesOf })).toMatchObject({ status: "ambiguous" });
    // A word of the weapon's long name only (a maker) isn't what players call it.
    expect(matchItemReference(catalog, "Armament", { typesOf })).toMatchObject({ status: "ambiguous" });
  });

  it("resolves a weapon's name start that its parts' names also start to the weapon (\"HK G3\" is the G3, not its bipod)", () => {
    const types: Record<string, string[]> = {
      "HK G3 SEF 7.62x51 battle rifle": ["gun"],
      "HK G3 bipod": ["mods"],
      "HK G3 cocking handle": ["mods"],
      "HK G36 5.56x45 assault rifle": ["gun"],
      "HK G36 bipod": ["mods"],
      "HK G36 5.56x45 flash hider": ["mods"],
      "Steyr AUG A1 5.56x45 assault rifle": ["gun"],
      "Steyr AUG A3 5.56x45 assault rifle": ["gun"],
      "Steyr AUG A1 charging handle": ["mods"],
    };
    const catalog = indexCatalog([
      entry("HK G3 bipod", "G3"),
      entry("HK G3 cocking handle", "G3 CH"),
      entry("HK G3 SEF 7.62x51 battle rifle", "G3"),
      entry("HK G36 bipod", "G36"),
      entry("HK G36 5.56x45 flash hider", "G36 FH"),
      entry("HK G36 5.56x45 assault rifle", "G36"),
      entry("Steyr AUG A1 charging handle", "AUG A1 CH"),
      entry("Steyr AUG A1 5.56x45 assault rifle", "AUG A1"),
      entry("Steyr AUG A3 5.56x45 assault rifle", "AUG A3"),
    ]);
    const typesOf = (item: { name: string }) => types[item.name];
    // Before, the shortest of the tied names won: the bipods.
    expect(matchItemReference(catalog, "HK G3", { typesOf })).toEqual({
      status: "found",
      item: expect.objectContaining({ name: "HK G3 SEF 7.62x51 battle rifle" }),
      matchedBy: "search",
      alternatives: [],
      assumed: 'Read "HK G3" as the weapon HK G3 SEF 7.62x51 battle rifle.',
    });
    expect(matchItemReference(catalog, "HK G36", { typesOf })).toMatchObject({ status: "found", item: { name: "HK G36 5.56x45 assault rifle" } });
    // A part's own name is still the part's.
    expect(matchItemReference(catalog, "HK G36 bipod", { typesOf })).toMatchObject({ status: "found", item: { name: "HK G36 bipod" }, matchedBy: "name" });
    expect(matchItemReference(catalog, "G36 flash hider", { typesOf })).toMatchObject({ status: "found", item: { name: "HK G36 5.56x45 flash hider" } });
    // Two weapons it fits equally are the candidates, without their parts. Before, a part was guessed.
    expect(matchItemReference(catalog, "Steyr AUG", { typesOf })).toEqual({ status: "ambiguous", candidates: ["Steyr AUG A1 5.56x45 assault rifle", "Steyr AUG A3 5.56x45 assault rifle"] });
  });

  it("lists the weapons a shared short name most plausibly means, not only the parts that carry it", () => {
    const guns = indexCatalog([
      entry("Mosin Rifle 7.62x54R 5-round magazine", "Mosin"),
      entry("Mosin Rifle Tacfire pistol grip", "Mosin"),
      entry("Mosin Rifle AIM Sports Recoil Pad", "Recoil pad"),
      entry("Mosin 7.62x54R bolt-action rifle (Sniper)", "Mosin Sniper"),
      entry("Mosin 7.62x54R bolt-action rifle (Sniper) Default", "Mosin Sniper Default"),
      entry("Mosin 7.62x54R bolt-action rifle (Sniper) Obrez", "Mosin Sniper Obrez"),
      entry("Mosin 7.62x54R bolt-action rifle (Sniper) Obrez M", "Mosin Sniper Obrez M"),
      entry("Mosin 7.62x54R bolt-action rifle (Infantry)", "Mosin Infantry"),
      entry("Mosin 7.62x54R bolt-action rifle (Infantry) Default", "Mosin Infantry Default"),
      entry("SVD 7.62x54R 10-round magazine", "SVD"),
      entry("SVD 7.62x54R 20-round magazine", "SVD"),
      entry("SVDS 7.62x54R sniper rifle", "SVDS"),
      entry("SVDS 7.62x54R sniper rifle Default", "SVDS Default"),
      entry("Car first aid kit", "Car"),
      entry("Folding car key", "Car"),
      entry("TKPD 9.3x64 carbine", "TKPD"),
      entry("TKPD 9.3x64 carbine Assault", "TKPD Assault"),
    ]);
    expect(matchItemReference(guns, "Mosin")).toEqual({
      status: "ambiguous",
      candidates: [
        "Mosin 7.62x54R bolt-action rifle (Sniper)",
        "Mosin 7.62x54R bolt-action rifle (Infantry)",
        "Mosin Rifle 7.62x54R 5-round magazine",
        "Mosin Rifle Tacfire pistol grip",
      ],
    });
    expect(matchItemReference(guns, "svd")).toEqual({
      status: "ambiguous",
      candidates: ["SVDS 7.62x54R sniper rifle", "SVD 7.62x54R 10-round magazine", "SVD 7.62x54R 20-round magazine"],
    });
    // A word that only starts a longer word ("car" in "carbine") does not add the weapon.
    expect(matchItemReference(guns, "car")).toEqual({ status: "ambiguous", candidates: ["Car first aid kit", "Folding car key"] });
  });

  it("matches typos as fuzzy and suggests names for references it cannot match", () => {
    expect(matchItemReference(index, "graphics crad")).toMatchObject({
      status: "found",
      matchedBy: "fuzzy",
      item: { name: "Graphics card" },
    });
    expect(matchItemReference(index, "graphics zzzz")).toEqual({ status: "none", suggestions: ["Graphics card"] });
    expect(matchItemReference(index, "zzzzqqq")).toEqual({ status: "none", suggestions: [] });
    expect(matchItemReference(index, "   ")).toEqual({ status: "none", suggestions: [] });
  });

  it("finds a name inside a reference with extra words, and returns candidates when two different names fit", () => {
    const keys = indexCatalog([
      entry("RB-BK marked key", "RB-BK"),
      entry("RB-PSP1 key", "RB-PSP1"),
      entry("Dorm room 314 marked key", "314"),
      entry("5.56x45mm M856A1", "M856A1"),
      entry("5.56x45mm M856A1 ammo pack (50 pcs)", "M856A1"),
      entry("Gas analyzer", "GasAn"),
      entry("Gas mask air filter", "Filter"),
      entry("Military cable", "MCable"),
      entry("Factory exit key", "Exit"),
      entry("Factory emergency exit key", "Exit"),
      entry("TerraGroup Labs keycard (Red)", "Red"),
    ]);
    expect(matchItemReference(keys, "RB-BK marked room key")).toEqual({
      status: "found",
      matchedBy: "search",
      item: expect.objectContaining({ name: "RB-BK marked key" }),
      assumed: 'No item matches "RB-BK marked room key"; using RB-BK marked key, whose name\'s words are all in it.',
    });
    // Repeated words, as a model writes a short name after the name; the pack's extra words keep it out.
    expect(matchItemReference(keys, "5.56x45mm M856A1 (M856A1)")).toMatchObject({ status: "found", item: { name: "5.56x45mm M856A1" } });
    expect(matchItemReference(keys, "gas analyzer for quests")).toMatchObject({ status: "found", item: { name: "Gas analyzer" } });
    // The name with the most of the words wins; two different items that fit equally well are candidates, not a guess.
    expect(matchItemReference(keys, "factory exit key emergency room")).toMatchObject({ status: "found", item: { name: "Factory emergency exit key" } });
    expect(matchItemReference(keys, "gas analyzer military cable")).toEqual({
      status: "ambiguous",
      candidates: ["Gas analyzer", "Military cable"],
    });
    // One word, or a name that covers under half the reference, is not enough.
    expect(matchItemReference(keys, "red card for the labs please")).toMatchObject({ status: "none" });
    expect(matchItemReference(keys, "the gas analyzer that my friend told me to find somewhere")).toMatchObject({ status: "none" });
  });

  it("counts a preset as its item, even when the item's name ends in a bracket", () => {
    const carrier = "ECLiPSE RBAV-AF plate carrier (Ranger Green)";
    const typesOf = (item: { name: string }) => (item.name.endsWith(" Default") ? ["preset"] : ["armor"]);
    const own = indexCatalog([carrier, `${carrier} Default`].map((name) => entry(name, null)));
    expect(matchItemReference(own, "eclipse", { typesOf })).toMatchObject({ status: "found", item: { name: carrier } });
    // Two carriers are still two, and so are two that only differ inside the bracket.
    const other = "ECLiPSE RBAV-AF plate carrier (Ranger Green Dark)";
    const two = indexCatalog([carrier, `${carrier} Default`, other, `${other} Default`].map((name) => entry(name, null)));
    expect(matchItemReference(two, "eclipse", { typesOf })).toEqual({ status: "ambiguous", candidates: [carrier, other] });
  });
});
