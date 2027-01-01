import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";
import { chip, empty, heading, panel } from "@/app/components/quests/quest-bits";
import { WikiQuestBadges } from "@/app/components/quests/wiki-quest-rows";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { WikiCredit, WikiSections } from "@/app/components/wiki/wiki-text";
import { itemHref } from "@/app/lib/item-links";
import type { WikiQuest } from "@/app/lib/quests/types";
import type { Metadata } from "@/app/lib/seo/metadata";
import { QUEST_HUB_NAME } from "@/app/lib/seo/quests";
import { COMMUNITY_GOAL_NOTE } from "@/app/lib/wiki/community-goal";
import type { WikiPageSection } from "@/app/lib/wiki/page-sections";
import { MODE_LABEL, type GameMode } from "@/components/game-mode/mode";
import { ServerQuestModeNote } from "@/components/game-mode/server-mode-note";

/** What the page of a quest only the wiki has so far renders (wiki-quest.server.ts). */
export interface WikiQuestPageData {
  /** The visitor's game mode; the quest may not be in it. */
  gameMode: GameMode;
  wikiQuest: WikiQuest;
  guide: WikiPageSection[];
  dialogue: WikiPageSection[];
  /** The items it needs that have a page here, to link them in the objectives. */
  items: { name: string; normalizedName: string | null }[];
  /** The other wiki quests' page slugs by name, to link the ones before and after. */
  slugs: Record<string, string>;
  metadata: Metadata;
}

export function wikiQuestMetadata(quest: WikiQuest): Metadata {
  const title = `${quest.name}: Objectives and Rewards`;
  const from = quest.trader ? `${quest.trader}'s quest ${quest.name}` : `The quest ${quest.name}`;
  const description = `${from} in Escape from Tarkov: what the wiki knows so far about its objectives, rewards and what comes before and after.`;
  const url = `/quests/${quest.slug}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { title: `${title} | EFT Toolset`, description, url, type: "article", images: [{ url: "/home-og-image.png", width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title: `${title} | EFT Toolset`, description, images: ["/home-og-image.png"] },
  };
}

const LINK = "underline-offset-2 hover:text-accent-hi hover:underline";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className={heading}>
        {title}
      </h2>
      {children}
    </section>
  );
}

const Unknown = ({ children }: { children: ReactNode }) => <p className={empty}>{children}</p>;

/** Quest names, linked to their page here or else looked up in the quest list. */
function QuestNames({ names, slugs, none }: { names: string[]; slugs: Record<string, string>; none: string }) {
  if (names.length === 0) return <p className="text-sm text-ink-muted">{none}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <li key={name}>
          {slugs[name] ? (
            <Link href={`/quests/${slugs[name]}`} className={chip}>
              {name}
            </Link>
          ) : (
            <span className="inline-block border border-line-2 px-2.5 py-1.5 text-xs text-ink-soft">{name}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** An objective with the items it names linked to their pages, not to the rundown: that one counts only tarkov.dev's quests, so it would say no quest needs them. */
function ObjectiveText({ text, items }: { text: string; items: WikiQuestPageData["items"] }) {
  const parts: ReactNode[] = [];
  let rest = text;
  while (rest) {
    const lower = rest.toLowerCase();
    const found = items
      .map((item) => ({ item, at: lower.indexOf(item.name.toLowerCase()) }))
      .filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at || b.item.name.length - a.item.name.length)[0];
    if (!found) break;
    const end = found.at + found.item.name.length;
    parts.push(
      rest.slice(0, found.at),
      <Link key={parts.length} href={itemHref(found.item)} className="text-accent-hi underline-offset-2 hover:underline">
        {rest.slice(found.at, end)}
      </Link>
    );
    rest = rest.slice(end);
  }
  return [...parts, rest];
}

export function WikiQuestPage({ data }: { data: WikiQuestPageData }) {
  const { gameMode, wikiQuest: quest, guide, dialogue, items, slugs } = data;
  const credit = { title: quest.name, url: quest.wikiLink, snapshotDate: quest.snapshotDate };
  const label = "text-3xs font-bold uppercase tracking-widest text-ink-low";
  const modes = quest.modes.map((mode) => MODE_LABEL[mode]).join(", ");
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: QUEST_HUB_NAME, path: "/quests" },
          { name: quest.name, path: `/quests/${quest.slug}` },
        ])}
      />
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/quests" className={LINK}>
              {QUEST_HUB_NAME}
            </Link>
            {quest.trader && ` / ${quest.trader}`}
          </nav>
        }
        title={quest.name}
        actions={<AskKnightLink prompt={`Walk me through the quest ${quest.name}. What do I need to bring and do?`} send label="Ask Knight about this quest" />}
        meta={
          <>
            <p>
              {[quest.trader, quest.maps.join(", ") || "no map given", quest.loyaltyLevel !== null && `${quest.trader ?? "trader"} LL${quest.loyaltyLevel}`].filter(Boolean).join(" · ")}
              {" · "}
              <a href={quest.wikiLink} rel="noopener noreferrer" target="_blank" className="inline-flex items-center gap-0.5 text-accent-hi underline-offset-2 hover:underline">
                Wiki <ExternalLink aria-hidden className="h-3 w-3" />
              </a>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <WikiQuestBadges quest={quest} />
            </div>
          </>
        }
        intro={
          <>
            {!quest.modes.includes(gameMode) && (
              <strong className="font-semibold text-amber-200">
                Only in {modes}: this quest isn&apos;t in {MODE_LABEL[gameMode]}.{" "}
              </strong>
            )}
            This comes from the wiki: tarkov.dev doesn&apos;t have the quest yet, so it can&apos;t be ticked off here, and anything the wiki leaves out is marked as not known yet.
            <span className="sr-only">
              {" "}
              <ServerQuestModeNote rendered={gameMode} />
            </span>
          </>
        }
      />

      <Section id="objectives" title="Objectives">
        {quest.communityGoal && <p className={`${panel} px-3 py-2 text-sm text-ink`}>{COMMUNITY_GOAL_NOTE}</p>}
        {quest.objectives.length > 0 ? (
          <ol className={`${panel} divide-y divide-raised-2`}>
            {quest.objectives.map((objective, index) => (
              <li key={index} className="px-3 py-2 text-sm text-ink">
                <ObjectiveText text={objective.text} items={items} />
                {objective.optional && <span className="text-ink-low"> (optional)</span>}
              </li>
            ))}
          </ol>
        ) : (
          <Unknown>Not known yet: the wiki lists no objectives.</Unknown>
        )}
      </Section>

      <Section id="rewards" title="Rewards">
        {quest.rewards.length > 0 ? (
          <div className={`${panel} flex flex-col gap-4 p-4`}>
            {quest.rewards.map((group, index) => (
              <div key={index} className="flex flex-col gap-1.5">
                {group.heading && <h3 className={label}>{group.heading}</h3>}
                <ul className="flex flex-col gap-1 text-sm text-ink">
                  {group.lines.map((line, lineIndex) => (
                    <li key={lineIndex} className={line.detail ? "pl-4 text-xs text-ink-mid" : undefined}>
                      {line.text}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <Unknown>Not known yet: the wiki lists no rewards.</Unknown>
        )}
      </Section>

      <Section id="requirements" title="Before and after">
        <div className={`${panel} grid grid-cols-1 gap-4 p-3 sm:grid-cols-2`}>
          <div className="flex flex-col gap-1.5">
            <h3 className={label}>Needs</h3>
            <QuestNames names={quest.after} slugs={slugs} none="The wiki names no quest before it." />
            {quest.loyaltyLevel !== null && (
              <p className="text-sm text-ink">
                {quest.trader ?? "Trader"} loyalty level {quest.loyaltyLevel}
              </p>
            )}
            {quest.requirements.map((requirement) => (
              <p key={requirement} className="text-sm text-ink">
                {requirement}
              </p>
            ))}
            <p className="text-xs text-ink-muted">Player level: not known yet.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <h3 className={label}>Leads to</h3>
            <QuestNames names={quest.leadsTo} slugs={slugs} none="The wiki names no quest after it." />
          </div>
        </div>
      </Section>

      <Section id="guide" title="Wiki guide">
        {guide.length > 0 ? (
          <div className={`${panel} p-4`}>
            <WikiSections sections={guide} />
            {quest.unknown.includes("guide") && <p className="mt-3 text-xs text-ink-muted">The wiki hasn&apos;t written the rest of this guide yet.</p>}
          </div>
        ) : (
          <Unknown>Not known yet: the wiki has no guide for this quest.</Unknown>
        )}
      </Section>

      {dialogue.length > 0 && (
        <details className="group flex flex-col">
          <summary className={`cursor-pointer ${heading}`}>Dialogue</summary>
          <div className={`${panel} mt-2 p-4`}>
            <WikiSections sections={dialogue} />
          </div>
        </details>
      )}

      <WikiCredit wiki={credit} />
    </div>
  );
}
