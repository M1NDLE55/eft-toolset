import { mapConfigs } from "@/app/lib/maps/maps-config";
import { undrawnMaps } from "@/app/lib/maps/undrawn";
import { getItemPageIndex, getQuestList, itemsPublishedAt } from "@/app/lib/api/tarkov-server";
import { requireForRender } from "@/app/lib/api/server-render";
import { SITE_ORIGIN as ORIGIN } from "@/app/lib/site";
import { listBestBuildWeapons } from "@/app/lib/builds/best-builds";
import { listGunsmithTasks } from "@/app/lib/builds/gunsmith-pages";
import { getAllAmmo } from "@/app/lib/api/tarkov-server";
import { groupAmmo } from "@/app/lib/seo/ammo";
import { getKeyCounts } from "@/app/lib/reference/keys";
import { questSitemapEntries, type SitemapQuest } from "@/app/lib/seo/sitemap-quests";
import { itemSitemapEntries } from "@/app/lib/seo/item-index";
import { mapQuestCounts, mapQuestsPath } from "@/app/lib/seo/map-quests";
import { wikiLastEdited, wikiSnapshotDate } from "@/app/lib/wiki/snapshot";

/** One URL in the sitemap. */
export interface SitemapEntry {
  url: string;
  lastModified?: string;
  changeFrequency: "daily" | "weekly" | "monthly" | "yearly";
  priority: number;
}

/** Quest pages with their wiki page's last edit; without the snapshot they're still listed, undated. */
async function questEntries(pvp: readonly SitemapQuest[], pve: readonly SitemapQuest[]) {
  try {
    const [edited, snapshotDate] = await Promise.all([wikiLastEdited([...pvp, ...pve].map((quest) => quest.name), "quest"), wikiSnapshotDate()]);
    return questSitemapEntries(pvp, pve, edited, snapshotDate);
  } catch {
    return questSitemapEntries(pvp, pve, new Map(), "").map(({ path }) => ({ path, lastModified: undefined }));
  }
}

const latest = (dates: (string | null | undefined)[]) => dates.reduce<string | undefined>((max, date) => (date && (!max || date > max) ? date : max), undefined);

/**
 * lastModified is set where we know when the page's content changed: an item page from tarkov.dev's
 * update time for that item, a quest page from its wiki page's last edit, and the pages built from
 * item prices (ammo, keys, builds, the flea market) from when tarkov.dev last published items.
 * Pages whose content only changes with the site's code (the home page, tools, policies) have none.
 */
export default async function sitemap(): Promise<SitemapEntry[]> {
  const [items, pveItems, seasonalItems, weaponSlugs, gunsmithSlugs, caliberSlugs, keyMaps, pvpQuests, pveQuests] = await Promise.all([
    requireForRender("Sitemap items", () => getItemPageIndex("regular")),
    requireForRender("Sitemap PVE prices", () => itemsPublishedAt("pve")),
    requireForRender("Sitemap seasonal prices", () => itemsPublishedAt("pvp-season")),
    requireForRender("Sitemap builds", async () => (await listBestBuildWeapons("regular")).map((weapon) => weapon.slug)),
    requireForRender("Sitemap Gunsmith", async () => (await listGunsmithTasks("regular")).map((task) => task.slug)),
    requireForRender("Sitemap ammo", async () => groupAmmo(await getAllAmmo("regular")).map((caliber) => caliber.slug)),
    requireForRender("Sitemap keys", async () => (await getKeyCounts("regular")).map((map) => map.key)),
    requireForRender("Sitemap quests", () => getQuestList("regular")),
    requireForRender("Sitemap PVE quests", async () => (await getQuestList("pve")).quests),
  ]);
  const quests = await questEntries(pvpQuests.quests, pveQuests);
  const questMaps = mapQuestCounts(pvpQuests).map((map) => map.key);
  const questsUpdated = latest(quests.map((quest) => quest.lastModified));
  const prices = items.publishedAt ?? undefined;
  type Route = { path: string; priority: number; changeFrequency: "daily" | "weekly" | "monthly" | "yearly"; lastModified?: string };
  const routes: Route[] = [
    { path: "/", priority: 1, changeFrequency: "monthly" },
    { path: "/item", priority: 0.9, changeFrequency: "weekly", lastModified: prices },
    { path: "/item-groups", priority: 0.4, changeFrequency: "monthly", lastModified: prices },
    { path: "/gun-builder", priority: 0.8, changeFrequency: "weekly" },
    { path: "/gun-builder/best", priority: 0.8, changeFrequency: "weekly", lastModified: prices },
    { path: "/gun-builder/gunsmith", priority: 0.8, changeFrequency: "weekly", lastModified: prices },
    { path: "/ammo", priority: 0.8, changeFrequency: "weekly", lastModified: prices },
    { path: "/keys", priority: 0.7, changeFrequency: "weekly", lastModified: prices },
    { path: "/quests", priority: 0.8, changeFrequency: "weekly", lastModified: questsUpdated },
    { path: "/flea-market/pve", priority: 0.8, changeFrequency: "daily", lastModified: pveItems ?? undefined },
    { path: "/flea-market/seasonal", priority: 0.7, changeFrequency: "daily", lastModified: seasonalItems ?? undefined },
    { path: "/season", priority: 0.8, changeFrequency: "weekly" },
    { path: "/maps", priority: 0.8, changeFrequency: "weekly" },
    { path: "/briefing", priority: 0.8, changeFrequency: "weekly" },
    { path: "/mcp", priority: 0.5, changeFrequency: "monthly" },
    { path: "/knight", priority: 0.5, changeFrequency: "monthly" },
    { path: "/credits", priority: 0.2, changeFrequency: "yearly" },
    { path: "/policies/disclaimer-and-use-policy", priority: 0.2, changeFrequency: "yearly" },
    ...[...mapConfigs, ...undrawnMaps].map((map): Route => ({ path: `/maps/${map.key}`, priority: 0.7, changeFrequency: "monthly" })),
    ...questMaps.map((map): Route => ({ path: mapQuestsPath(map), priority: 0.7, changeFrequency: "weekly", lastModified: questsUpdated })),
    ...caliberSlugs.map((slug): Route => ({ path: `/ammo/${slug}`, changeFrequency: "weekly", priority: 0.7, lastModified: prices })),
    ...keyMaps.map((map): Route => ({ path: `/keys/${map}`, changeFrequency: "weekly", priority: 0.6, lastModified: prices })),
    ...gunsmithSlugs.map((slug): Route => ({ path: `/gun-builder/gunsmith/${slug}`, changeFrequency: "weekly", priority: 0.7, lastModified: prices })),
    ...quests.map((quest): Route => ({ path: quest.path, changeFrequency: "weekly", priority: 0.6, lastModified: quest.lastModified })),
    ...weaponSlugs.map((slug): Route => ({ path: `/gun-builder/best/${slug}`, changeFrequency: "weekly", priority: 0.7, lastModified: prices })),
    ...itemSitemapEntries(items.pages).map((item): Route => ({ path: item.path, changeFrequency: "daily", priority: 0.6, lastModified: item.lastModified ?? prices })),
  ];
  return routes.map((route) => ({
    url: `${ORIGIN}${route.path}`,
    ...(route.lastModified ? { lastModified: route.lastModified } : {}),
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}

function escapeXml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** The sitemap as XML, in the layout the site has always served. */
export function sitemapXml(entries: readonly SitemapEntry[]) {
  const urls = entries.map((entry) =>
    [
      "<url>",
      `<loc>${escapeXml(entry.url)}</loc>`,
      ...(entry.lastModified ? [`<lastmod>${escapeXml(entry.lastModified)}</lastmod>`] : []),
      `<changefreq>${entry.changeFrequency}</changefreq>`,
      `<priority>${entry.priority}</priority>`,
      "</url>",
    ].join("\n")
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
