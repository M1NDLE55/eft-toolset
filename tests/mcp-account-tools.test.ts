// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agent, setupMcp } from "./helpers/mcp";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { planObject } from "@/app/lib/durable/access";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

let durable: ReturnType<typeof setupMcp>;

beforeEach(() => {
  durable = setupMcp(createTarkovFixtures());
});

describe("library tools", () => {
  it("saves, lists, edits with versions, reports conflicts with both versions, and deletes", async () => {
    const knight = await agent("knight");
    const saved = await knight.call<{ id: string; version: number; url: string }>("save_to_library", { type: "build", build: { weapon: "weapon" }, name: "Agent build" });
    expect(saved).toMatchObject({ version: 1, url: expect.stringMatching(/\/gun-builder\/[A-Za-z0-9_-]{22}$/) });
    const library = await knight.call<{ builds: { id: string; version: number }[]; usage: { builds: number } }>("list_library", {});
    expect(library.builds).toEqual([expect.objectContaining({ id: saved.id, version: 1 })]);
    expect(library.usage.builds).toBe(1);

    const evaluated = await knight.call<{ shareLink: string }>("evaluate_build", { build: { savedBuildId: saved.id } });
    expect(evaluated.shareLink).toContain("#b=");
    const modified = await knight.call<{ saved: { version: number } }>("modify_build", { build: { savedBuildId: saved.id }, changes: [{ action: "install", slotPath: ["slot"], item: "mod" }], saveTo: { id: saved.id } });
    expect(modified.saved.version).toBe(2);

    // Same slot changed since version 1: a conflict, with the fields and both versions.
    const clash = await knight.fail("save_to_library", { type: "build", id: saved.id, baseVersion: 1, build: { weapon: "weapon" }, name: "Agent build" });
    expect(clash.error).toMatchObject({ code: "conflict", details: { fields: ["slot:slot"], theirs: { version: 2 } } });
    expect(await knight.fail("delete_from_library", { type: "build", id: saved.id, baseVersion: 1 })).toMatchObject({ error: { code: "conflict" } });
    expect(await knight.call("delete_from_library", { type: "build", id: saved.id, baseVersion: 2 })).toMatchObject({ done: true });
  });

  it("saves item groups with matched items, and retries safely with a requestId", async () => {
    const knight = await agent("knight");
    const first = await knight.call<{ id: string; itemMatches: { input: string; item: string | null }[] }>("save_to_library", { type: "item_group", name: "Loot", items: ["Test Rifle", "zzzz qqqq"], requestId: "req-1" });
    expect(first.itemMatches).toEqual([
      { input: "Test Rifle", item: "Test Rifle" },
      { input: "zzzz qqqq", item: null },
    ]);
    const again = await knight.call<{ id: string }>("save_to_library", { type: "item_group", name: "Loot", items: ["Test Rifle"], requestId: "req-1" });
    expect(again.id).toBe(first.id);
    const updated = await knight.call<{ version: number }>("save_to_library", { type: "item_group", id: first.id, baseVersion: 1, add: ["Test Mod"] });
    expect(updated.version).toBe(2);
  });

  it("lists item groups' item names with includeItems, for pricing them", async () => {
    const knight = await agent("knight");
    await knight.call("save_to_library", { type: "item_group", name: "Loot", items: ["Test Rifle", "Test Mod"] });
    type Groups = { itemGroups: { name: string; items: number; itemNames?: string[] }[] };
    const plain = await knight.call<Groups>("list_library", { type: "item_group" });
    expect(plain.itemGroups).toEqual([expect.objectContaining({ name: "Loot", items: 2 })]);
    expect(plain.itemGroups[0]).not.toHaveProperty("itemNames");
    const full = await knight.call<Groups>("list_library", { type: "item_group", includeItems: true });
    expect(full.itemGroups[0]).toMatchObject({ name: "Loot", items: 2, itemNames: ["Test Rifle", "Test Mod"] });
  });

  it("shares a copy link another agent opens and copies, and needs sign-in for any of it", async () => {
    const knight = await agent("knight");
    const saved = await knight.call<{ id: string }>("save_to_library", { type: "build", build: { weapon: "weapon" }, name: "Shared" });
    const link = await knight.call<{ url: string }>("share_link", { type: "build", id: saved.id, access: "copy" });
    const other = await agent("rook");
    const opened = await other.call<{ kind: string; can: string[]; owner: string }>("open_link", { link: link.url });
    expect(opened).toMatchObject({ kind: "build", can: ["view", "copy"] });
    expect(opened.owner).toMatch(/^Scav-/);
    const copied = await other.call<{ id: string }>("copy_from_link", { link: link.url });
    expect(copied.id).not.toBe(saved.id);
    expect((await knight.call<{ links: { copies: number }[] }>("list_links", { type: "build", id: saved.id })).links[0].copies).toBe(1);
    await knight.call("revoke_link", { link: link.url });
    expect((await other.fail("open_link", { link: link.url })).message).toMatch(/revoked/);
  });
});

describe("live raid plan tools", () => {
  it("saves a plan, reads it with ids, edits it live with place names, and enforces roles", async () => {
    const knight = await agent("knight");
    const created = await knight.call<{ planId: string; planUrl: string; shareLink: string }>("create_raid_plan", { map: "factory", name: "Factory run", route: [{ place: "Gate" }], save: true });
    expect(created.planUrl).toContain(`/maps/p/${created.planId}`);

    const read = await knight.call<{ rev: number; role: string; route: { id: string }[] }>("read_raid_plan", { link: created.planUrl });
    expect(read).toMatchObject({ rev: 0, role: "owner" });
    const edited = await knight.call<{ rev: number; created: { op: number; id: string }[] }>("edit_raid_plan", {
      plan: created.planId,
      ops: [
        { op: "add_waypoint", at: { x: 10, z: 10 }, insertAfter: read.route[0].id },
        { op: "add_note", at: { place: "Gate" }, title: "Exit here", body: "Bring the key" },
      ],
    });
    expect(edited.rev).toBe(1);
    expect(edited.created).toHaveLength(2);
    const noteId = edited.created[1].id;
    const notes = (await knight.call<{ notes: { id: string; textRev: number }[] }>("read_raid_plan", { link: created.planId })).notes;
    expect(notes.find((note) => note.id === noteId)?.textRev).toBe(1);
    await knight.call("edit_raid_plan", { plan: created.planId, ops: [{ op: "set_note_text", target: noteId, body: "No key needed", expectRev: 1 }] });
    // A second edit from the same stale revision is a conflict, not a silent overwrite.
    expect(await knight.fail("edit_raid_plan", { plan: created.planId, ops: [{ op: "set_note_text", target: noteId, body: "Stale", expectRev: 1 }] })).toMatchObject({ error: { code: "conflict" } });

    const invite = await knight.call<{ url: string }>("share_link", { type: "raid_plan", id: created.planId, access: "invite", role: "editor" });
    const rook = await agent("rook");
    expect(await rook.call("join_raid_plan", { invite: invite.url })).toMatchObject({ role: "editor" });
    const members = await knight.call<{ members: { name: string; key: string; role: string }[] }>("list_raid_plan_members", { plan: created.planId });
    const rookKey = members.members.find((member) => member.role === "editor")!.key;
    await knight.call("manage_raid_plan", { plan: created.planId, action: "set_role", member: rookKey, role: "viewer" });
    expect(await rook.fail("edit_raid_plan", { plan: created.planId, ops: [{ op: "rename", name: "Mine" }] })).toMatchObject({ error: { code: "forbidden" } });
    await knight.call("manage_raid_plan", { plan: created.planId, action: "transfer", member: rookKey });
    expect(await planObject(durable.env, created.planId).ownerId()).toBe("user_dev_rook");

    // Edits from MCP are attributed to the user, via AI, with the client's name.
    const snapshot = await planObject(durable.env, created.planId).snapshot("user_dev_rook");
    expect(snapshot.ok && snapshot.value.doc.notes[noteId].body).toBe("No key needed");
    expect(await rook.call("report_content", { plan: created.planId, reason: "other" }).catch((error: Error) => error.message)).toMatch(/your own plan/);
  });

  it("logs why a map, place, quest, id or member was refused, never the name", async () => {
    const knight = await agent("knight");
    const { planId } = await knight.call<{ planId: string }>("create_raid_plan", { map: "factory", route: [{ place: "Gate" }], save: true });
    const refusal = async (tool: string, args: Record<string, unknown>) => {
      vi.mocked(console.info).mockClear();
      const { message } = await knight.fail(tool, args);
      const line = vi.mocked(console.info).mock.calls.map(([entry]) => String(entry)).findLast((entry) => entry.includes('"mcp_tool_call"'))!;
      expect(line).not.toMatch(/zzzz|gaet|test/i);
      return { message, rejection: (JSON.parse(line) as { rejection?: unknown }).rejection };
    };
    const notFound = { reason: "not_found", offered: 0 };

    const map = await refusal("create_raid_plan", { map: "zzzz" });
    expect(map.rejection).toEqual({ reason: "not_found", offered: /Maps: (.*)\.$/.exec(map.message)![1].split(", ").length });
    // Two places and a point off the map: the names suggested for both places.
    const places = await refusal("create_raid_plan", { map: "factory", route: [{ place: "Gaetz" }, { x: 9999, z: 9999 }], notes: [{ at: { place: "zzzz" }, title: "Here" }] });
    expect(places.message).toMatch(/outside Factory/);
    expect(places.message).toMatch(/"zzzz"/);
    const suggested = [...places.message.matchAll(/Did you mean (.*?)\?(?:\n|$)/g)].flatMap(([, names]) => names.split("; "));
    expect(suggested.length).toBeGreaterThan(0);
    expect(places.rejection).toEqual({ reason: "not_found", offered: suggested.length });
    // A point off the map is no name at all.
    expect((await refusal("create_raid_plan", { map: "factory", route: [{ x: 9999, z: 9999 }] })).rejection).toEqual({ reason: "other", offered: null });

    expect((await refusal("create_raid_plan", { map: "factory", quests: ["zzzz"] })).rejection).toEqual(notFound);
    expect((await refusal("edit_raid_plan", { plan: planId, ops: [{ op: "add_quest", quest: "zzzz" }] })).rejection).toEqual(notFound);
    expect((await refusal("edit_raid_plan", { plan: planId, ops: [{ op: "add_waypoint", at: { x: 1, z: 1 }, insertAfter: "zzzz" }] })).rejection).toEqual(notFound);
    expect((await refusal("manage_raid_plan", { plan: planId, action: "transfer", member: "zzzz" })).rejection).toEqual(notFound);
    expect((await refusal("open_link", { link: `http://localhost/join#${"z".repeat(21)}` })).rejection).toEqual(notFound);
    expect((await refusal("evaluate_build", { build: { savedBuildId: "zzzzzzzzzzzzzzzzzzzzzz" } })).rejection).toEqual(notFound);
  });

  it("explains how to edit a plan given its share link, an /s/ link, an invite, or its name, instead of a plan id", async () => {
    const knight = await agent("knight");
    // Without save, create_raid_plan returns only a share link: the plan is inside it.
    const unsaved = await knight.call<{ shareLink: string; planId?: string }>("create_raid_plan", { map: "factory", name: "Factory run", route: [{ place: "Gate" }] });
    expect(unsaved.planId).toBeUndefined();
    const ops = [{ op: "add_waypoint", at: { x: 10, z: 10 } }];
    const fromShareLink = await knight.fail("edit_raid_plan", { plan: unsaved.shareLink, ops });
    expect(fromShareLink.error).toMatchObject({ code: "invalid_input" });
    expect(fromShareLink.message).toMatch(/^That is a share link: the plan is stored inside the link.*copy_from_link.*save: true/);

    // What the message says works: copy_from_link saves it, and its id takes the edit.
    const copied = await knight.call<{ id: string }>("copy_from_link", { link: unsaved.shareLink });
    expect((await knight.call<{ rev: number }>("edit_raid_plan", { plan: copied.id, ops })).rev).toBe(1);

    const view = await knight.call<{ url: string }>("share_link", { type: "raid_plan", id: copied.id, access: "view" });
    expect((await knight.fail("edit_raid_plan", { plan: view.url, ops })).message).toMatch(/^That is an \/s\/ link.*list_library/);
    const invite = await knight.call<{ url: string }>("share_link", { type: "raid_plan", id: copied.id, access: "invite", role: "editor" });
    expect((await knight.fail("edit_raid_plan", { plan: invite.url, ops })).message).toMatch(/^That is an invite link: accept it with join_raid_plan/);
    expect((await knight.fail("edit_raid_plan", { plan: "Factory run", ops })).message).toMatch(/^Give an account plan's id.*list_library.*save: true/);
  });

  it("returns limit errors with the limit and usage", async () => {
    const knight = await agent("knight");
    for (let index = 0; index < 20; index += 1) await knight.call("create_raid_plan", { map: "factory", name: `P${index}`, save: true });
    const refused = await knight.fail("create_raid_plan", { map: "factory", name: "One more", save: true });
    expect(refused.error).toMatchObject({ code: "limit", retryable: false, details: { limit: 20, used: 20 } });
  });
});
