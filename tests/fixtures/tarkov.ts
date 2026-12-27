export function createTarkovFixtures(): Record<string, unknown> {
  return {
    items: {
      data: {
        items: {
          weapon: {
            id: "weapon",
            name: "weapon-name",
            shortName: "weapon-short",
            normalizedName: "test-rifle",
            gridImageLink: "https://assets.tarkov.dev/weapon.webp",
            wikiLink: "https://example.com/weapon",
            width: 2,
            height: 1,
            weight: 3.5,
            basePrice: 25_000,
            lastLowPrice: 50_000,
            avg24hPrice: 55_000,
            changeLast48hPercent: 5,
            types: ["gun"],
            buyFromTrader: [
              { trader: "trader", priceRUB: 45_000, minTraderLevel: 1 },
              { trader: "trader", priceRUB: 40_000, minTraderLevel: 3 },
            ],
            sellToTrader: [{ trader: "trader", priceRUB: 20_000 }],
            properties: {
              propertiesType: "ItemPropertiesWeapon",
              ergonomics: 50,
              recoilVertical: 100,
              recoilHorizontal: 200,
              fireRate: 700,
              fireModes: ["single"],
              defaultAmmo: "ammo",
              allowedAmmo: ["ammo", "mod"],
              defaultPreset: "preset",
              presets: ["preset"],
              slots: [
                {
                  id: "slot",
                  name: "slot-name",
                  nameId: "mod_scope",
                  required: true,
                  filters: { allowedItems: ["mod"] },
                },
              ],
            },
          },
          mod: {
            id: "mod",
            name: "mod-name",
            shortName: "mod-short",
            normalizedName: "test-mod",
            weight: 0.2,
            lastLowPrice: 12_000,
            conflictingItems: ["other"],
            conflictingSlotIds: ["slot-2"],
            buyFromTrader: [{ trader: "trader", priceRUB: 10_000 }],
            properties: {
              propertiesType: "ItemPropertiesWeaponMod",
              ergonomics: -2,
              recoilModifier: -0.05,
            },
          },
          ammo: {
            id: "ammo",
            name: "ammo-name",
            normalizedName: "test-ammo",
            buyFromTrader: [{ trader: "trader", priceRUB: 150, minTraderLevel: 2 }],
            properties: { propertiesType: "ItemPropertiesAmmo", caliber: "Caliber556x45NATO", damage: 54, penetrationPower: 31, armorDamage: 37, fragmentationChance: 0.5, initialSpeed: 922 },
          },
          preset: {
            id: "preset",
            name: "preset-name",
            normalizedName: "test-preset",
            properties: { propertiesType: "ItemPropertiesPreset", baseItem: "weapon" },
            containsItems: [{ item: "weapon", count: 1 }, { item: "mod", count: 2 }],
          },
          reward: { id: "reward", name: "reward-name", normalizedName: "reward" },
          key: { id: "key", name: "key-name", normalizedName: "test-key" },
        },
        fleaMarket: { sellOfferFeeRate: 0.03, sellRequirementFeeRate: 0.03 },
      },
    },
    items_en: {
      data: {
        "weapon-name": "Test Rifle",
        "weapon-short": "Rifle",
        "mod-name": "Test Mod",
        "mod-short": "Mod",
        "ammo-name": "Test Ammo",
        "preset-name": "Test Preset",
        "reward-name": "Reward",
        "key-name": "Test Key",
        "slot-name": "Scope",
        single: "Single fire",
      },
    },
    traders: {
      data: { trader: { id: "trader", name: "trader-name", normalizedName: "tester" } },
    },
    traders_en: { data: { "trader-name": "Tester" } },
    // The feed's own quirks: a start before the season's, an exclusion listed on one side only (hercules
    // on empty), one naming a modifier that doesn't exist, and a modifier with no English yet (fresh).
    season: {
      data: {
        id: "s2",
        name: "s2 name",
        start: Date.UTC(2026, 9, 5),
        end: Date.UTC(2027, 5, 30, 9),
        imageLink: "https://assets.tarkov.dev/s2-poster.webp",
        perks: {
          common: [{ id: "uninsured", name: "uninsured name", description: "uninsured description", points: null, exclusiveToPerks: [], imageLink: "https://elsewhere.example/x.webp" }],
          personal: [
            { id: "hercules", name: "hercules name", description: "hercules description", points: -6, exclusiveToPerks: ["empty", "gone"], imageLink: "https://assets.tarkov.dev/hercules.webp" },
            { id: "empty", name: "empty name", description: "empty description", points: 2, exclusiveToPerks: [], imageLink: null },
            { id: "market", name: "market name", description: "market description", points: 8, exclusiveToPerks: [], imageLink: null },
            { id: "fresh", name: "fresh name", description: "fresh description", points: -1, exclusiveToPerks: ["fresh"], imageLink: null },
          ],
        },
      },
    },
    season_en: {
      data: {
        "s2 name": "UNTAR CONTROL",
        "uninsured name": "No Insurance",
        "uninsured description": "Insurance is unavailable",
        "hercules name": "Hercules",
        "hercules description": "Start stronger\nand <b>faster</b>",
        "empty name": "Zero to Hero",
        "empty description": "Start with nothing",
        "market name": "No Flea Market",
        "market description": "No flea",
      },
    },
    tasks: {
      data: {
        tasks: {
          task: {
            id: "task",
            name: "task-name",
            trader: "trader",
            minPlayerLevel: 10,
            wikiLink: "https://example.com/task",
            objectives: [{ description: "task-objective", items: ["weapon"] }],
          },
        },
      },
    },
    tasks_en: { data: { "task-name": "Test Task", "task-objective": "Find the rifle" } },
    barters: {
      data: [
        {
          trader: "trader",
          minTraderLevel: 2,
          taskUnlock: "task",
          requiredItems: [{ item: "weapon", count: 2 }],
          offeredItem: { item: "reward", count: 1 },
        },
      ],
    },
    crafts: {
      data: [
        {
          station: "station",
          level: 3,
          taskUnlock: "task",
          requiredItems: [{ item: "weapon", count: 1 }],
          productItem: { item: "reward", count: 2 },
        },
      ],
    },
    hideout: {
      data: {
        station: {
          id: "station",
          name: "station-name",
          normalizedName: "workbench",
          levels: [
            {
              level: 1,
              itemRequirements: [
                { item: "mod", count: 2, attributes: { foundInRaid: true } },
                { item: "weapon", count: 1, attributes: { foundInRaid: false } },
              ],
              bonuses: [{ type: "ExperienceRate", value: 0.1 }],
            },
            {
              level: 2,
              itemRequirements: [{ item: "mod", count: 3, attributes: { foundInRaid: false } }],
              bonuses: [{ type: "AdditionalSlots", value: 5, slotItems: ["mod"] }],
            },
          ],
        },
      },
    },
    hideout_en: { data: { "station-name": "Workbench" } },
    maps: {
      data: {
        maps: {
          map: {
            normalizedName: "factory",
            players: "5-6",
            raidDuration: 20,
            extracts: [
              {
                id: "extract",
                name: "extract-name",
                faction: "pmc",
                position: { x: 1, y: 2, z: 3 },
              },
              {
                id: "car",
                name: "car-name",
                faction: "pmc",
                position: { x: 30, y: 1, z: -40 },
                transferItem: { item: "weapon", count: 1 },
              },
            ],
            transits: [
              {
                id: "12",
                description: "FAC_TRANSIT_12_DESC",
                conditions: "FAC_TRANSIT_12_COND",
                position: { x: 24, y: 1, z: 60 },
                outline: [
                  { x: 20, z: 57 },
                  { x: 28, z: 57 },
                  { x: 28, z: 63 },
                  { x: 20, z: 63 },
                ],
                top: 3.7,
                bottom: 0.78,
              },
              { id: "13", description: "FAC_TRANSIT_13_DESC", position: { x: 10, y: 0, z: -50 } },
            ],
            spawns: [
              { zoneName: "ZoneScavBase", sides: ["scav"], categories: ["player", "bot"], position: { x: -40, y: 1, z: 40 } },
              { zoneName: "ZoneScavBase", sides: ["scav"], categories: ["bot", "boss"], position: { x: -44, y: 1, z: 44 } },
              {
                zoneName: "0327c5d1-cc7f-432f-92dc-f95fb4719f1b",
                sides: ["pmc"],
                categories: ["player"],
                position: { x: 2, y: 2, z: 5 },
              },
            ],
            bosses: [
              {
                mob: "bossBully",
                spawnChance: 0.5,
                spawnLocations: [
                  { name: "ZoneScavBase", chance: 0.5 },
                  { name: "ZoneDormitory", chance: 0.5 },
                ],
                escorts: [{ mob: "followerBully", amount: [{ chance: 0.5, count: 2 }, { chance: 0.5, count: 4 }] }],
                spawnTime: -1,
              },
              { mob: "unknownBoss", spawnChance: "high" },
            ],
            locks: [
              {
                lockType: "door",
                key: "key",
                position: { x: 2, y: 3, z: 4 },
              },
            ],
            lootContainers: [
              { lootContainer: "container", position: { x: 3, y: 4, z: 5 } },
            ],
            stationaryWeapons: [
              { stationaryWeapon: "turret", position: { x: 4, y: 5, z: 6 } },
            ],
          },
        },
        lootContainers: {
          container: { id: "container", name: "container-name", normalizedName: "crate" },
        },
        stationaryWeapons: {
          turret: { id: "turret", name: "turret-name", normalizedName: "turret" },
        },
        mobs: { bossBully: { id: "bossBully", name: "bossBully" } },
      },
    },
    maps_en: {
      data: {
        "extract-name": "Gate",
        "car-name": "Car V-Ex",
        FAC_TRANSIT_12_DESC: "Transit to Woods",
        FAC_TRANSIT_12_COND: "Keycard required",
        ZoneScavBase: "Stronghold",
        ZoneDormitory: "Dorms",
        bossBully: "Reshala",
        "container-name": "Supply crate",
        "turret-name": "Mounted gun",
      },
    },
  };
}

/**
 * createTarkovFixtures with a small quest chain, for the quest tools and neededByYou:
 * Debut (qa1) → Checking (qb2) → Shootout (qc3, level 15), and Patrol (qd4, USEC only, after Debut).
 * Debut takes 2 Test Mod found in raid; Checking takes 1 Test Rifle and 3 Test Mod found in raid.
 */
export function createQuestFixtures(): Record<string, unknown> {
  const all = createTarkovFixtures();
  type Data = { data: Record<string, unknown> };
  const tasks = (all.tasks as Data).data.tasks as Record<string, unknown>;
  Object.assign(tasks, {
    qa1: {
      id: "qa1",
      name: "qa1-name",
      normalizedName: "debut",
      trader: "trader",
      minPlayerLevel: 1,
      kappaRequired: true,
      map: "map",
      objectives: [
        { id: "oa1", type: "findItem", description: "oa1-text", items: ["mod"], count: 2, foundInRaid: true, maps: ["map"] },
        { id: "oa2", type: "giveItem", description: "oa2-text", items: ["mod"], count: 2, foundInRaid: true },
      ],
      neededKeys: [{ map: "map", keys: ["key"] }],
      finishRewards: { items: [{ item: "reward", count: 1 }], traderStanding: [{ trader: "trader", standing: 0.01 }] },
    },
    qb2: {
      id: "qb2",
      name: "qb2-name",
      normalizedName: "checking",
      trader: "trader",
      minPlayerLevel: 5,
      taskRequirements: [{ task: "qa1", status: ["complete"] }],
      objectives: [
        { id: "ob2", type: "giveItem", description: "ob2-text", items: ["weapon"], count: 1, foundInRaid: false },
        { id: "ob4", type: "giveItem", description: "ob4-text", items: ["mod"], count: 3, foundInRaid: true },
      ],
    },
    qc3: {
      id: "qc3",
      name: "qc3-name",
      normalizedName: "shootout",
      trader: "trader",
      minPlayerLevel: 15,
      kappaRequired: true,
      map: "map",
      taskRequirements: [{ task: "qb2", status: ["complete"] }],
      objectives: [
        {
          id: "oc3",
          type: "visit",
          description: "oc3-text",
          maps: ["map"],
          zones: [{ map: "map", position: { x: 10.04, y: 1, z: -20.06 }, outline: [] }],
        },
      ],
    },
    qd4: {
      id: "qd4",
      name: "qd4-name",
      normalizedName: "patrol",
      trader: "trader",
      factionName: "USEC",
      taskRequirements: [{ task: "qa1", status: ["complete"] }],
      objectives: [{ id: "od4", type: "visit", description: "od4-text", maps: ["map"] }],
    },
  });
  Object.assign((all.tasks_en as Data).data, {
    "qa1-name": "Debut",
    "qb2-name": "Checking",
    "qc3-name": "Shootout",
    "qd4-name": "Patrol",
    "oa1-text": "Find Test Mod in raid",
    "oa2-text": "Hand over Test Mod",
    "ob2-text": "Hand over the rifle",
    "ob4-text": "Hand over Test Mod",
    "oc3-text": "Visit the office",
    "od4-text": "Patrol the area",
  });
  const map = ((all.maps as Data).data.maps as Record<string, Record<string, unknown>>).map;
  map.name = "factory-name";
  Object.assign((all.maps_en as Data).data, { "factory-name": "Factory" });
  return all;
}
