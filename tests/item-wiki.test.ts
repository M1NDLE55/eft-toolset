// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { readItemWiki, readItemWikiUses } from "@/app/lib/wiki/item-wiki";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { dumpOf, writeFixtureSnapshot } from "./fixtures/wiki";

const SALEWA = "544fb45d4bdc2dee738b4568";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

describe("an item's wiki page on the item page", () => {
  it("splits where to find it from notes, with each map under its location", async () => {
    const wiki = await readItemWiki(SALEWA);
    expect(wiki).toMatchObject({
      title: "Salewa first aid kit",
      url: "https://escapefromtarkov.fandom.com/wiki/Salewa_first_aid_kit",
      snapshotDate: "2026-09-29T15:33:26Z",
    });
    expect(wiki!.whereToFind.map((section) => section.heading)).toEqual(["Location"]);
    expect(wiki!.whereToFind[0].subsections.map((section) => section.heading)).toEqual(
      expect.arrayContaining(["Customs", "Interchange", "Reserve", "Shoreline", "Woods"])
    );
    expect(wiki!.notes.map((section) => section.heading)).toEqual(expect.arrayContaining(["Notes", "Quest rewards"]));
  });

  it("gives get_item the page's Notes lines as plain text, without list markers", async () => {
    const uses = await readItemWikiUses(SALEWA);
    expect(uses).toMatchObject({ title: "Salewa first aid kit", snapshotDate: "2026-09-29T15:33:26Z" });
    expect(uses!.lines.length).toBeGreaterThan(0);
    for (const line of uses!.lines) expect(line).not.toMatch(/^[-*\s]/);
    expect(await readItemWikiUses("0123456789abcdef01234567")).toBeNull();
  });

  it("returns nothing for an item without a page, or an id that isn't one", async () => {
    expect(await readItemWiki("0123456789abcdef01234567")).toBeNull();
    expect(await readItemWiki("../index")).toBeNull();
    expect(await readItemWiki("constructor")).toBeNull();
  });

  it("includes key unlock usage from the infobox and story-chapter lines under Quests", async () => {
    const keyId = "5780cf7f2459777de4559322";
    const keyXml = dumpOf([
      [
        "Dorm room 314 marked key",
        [
          "{{Infobox item",
          "|name = Dorm room 314 marked key",
          "|type = Key",
          "|usage = Unlocks room 314 (Marked room) in the three story dorms on Customs.",
          `|node = ${keyId}`,
          "}}",
          "==Quests==",
          "* Used in the story chapter [[The Ticket]]",
          "* 1 needed for a normal quest",
          "==Lock Location==",
          "Door to room 314 in three-story dorms on Customs.",
          "[[Category:Keys]]",
        ].join("\n"),
      ],
    ]);
    const dir = writeFixtureSnapshot(keyXml);
    setWikiSnapshotDirectory(dir);
    try {
      const uses = await readItemWikiUses(keyId);
      expect(uses?.lines).toEqual([
        "Unlocks room 314 (Marked room) in the three story dorms on Customs.",
        "Used in the story chapter The Ticket",
      ]);
    } finally {
      setWikiSnapshotDirectory(writeFixtureSnapshot());
    }
  });
});
