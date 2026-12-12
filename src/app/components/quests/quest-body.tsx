import { ChevronRight, Wrench } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { ReactNode } from "react";
import { ItemRow, ItemsNeeded } from "@/app/components/quests/quest-items";
import { ItemRundownQuest } from "@/app/components/item/rundown/rundown-link";
import { chip, heading, panel } from "@/app/components/quests/quest-bits";
import { ObjectiveChecklist, QuestCompletePanel, QuestRefLink, QuestTrackingProvider } from "@/app/components/quests/quest-tracker";
import { WikiImageStrip } from "@/app/components/quests/wiki-images";
import { PhoneClosedDetails } from "@/app/components/quests/phone-details";
import { cn } from "@/lib/utils";
import { WikiCredit, WikiSections } from "@/app/components/wiki/wiki-text";
import { ANY_MAP, mapLabels, questName, requirementLabel } from "@/app/lib/quests/display";
import { moneyLabel } from "@/app/lib/quests/shopping-list";
import type { QuestDetail, QuestRef, QuestRewards } from "@/app/lib/quests/types";
import { questKeyGroups, questSummary, rewardPhrases } from "@/app/lib/seo/quests";
import { placeWikiImages } from "@/app/lib/quests/wiki-images";
import type { QuestWiki } from "@/app/lib/wiki/quest-wiki";

const MAX_CHAIN_SHOWN = 12;

/** Section heading levels: the quest page's sections are h2; under a quest's own h2 (a briefing) they're h3. */
type Level = 2 | 3;

const Heading = ({ level, ...props }: { level: Level; id?: string; className?: string; children: ReactNode }) =>
  level === 2 ? <h2 {...props} /> : <h3 {...props} />;

const SubHeading = ({ level, ...props }: { level: Level; className?: string; children: ReactNode }) =>
  level === 2 ? <h3 {...props} /> : <h4 {...props} />;

interface SectionProps {
  id: string;
  title: string;
  level: Level;
  children: ReactNode;
  aside?: ReactNode;
  /** Fold it away under its heading, starting open or closed (a Disclosure). */
  fold?: "open" | "closed";
  className?: string;
}

function Section({ id, title, level, children, aside, fold, className }: SectionProps) {
  if (fold) {
    return (
      <Disclosure id={id} title={title} level={level} aside={aside} open={fold === "open"} className={className}>
        {children}
      </Disclosure>
    );
  }
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-2", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Heading level={level} id={id} className={heading}>
          {title}
        </Heading>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * A section that folds away under its heading; its content stays in the page while closed.
 * `phoneClosed` starts it open but closes it on a phone, once the page has loaded.
 */
function Disclosure({
  id,
  title,
  level,
  open,
  aside,
  children,
  className,
  phoneClosed,
}: Omit<SectionProps, "fold"> & { open?: boolean; phoneClosed?: boolean }) {
  const classes = cn("group flex flex-col", className);
  const body = (
    <>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-accent max-sm:min-h-10 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-accent transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        <Heading level={level} id={id} className={heading}>
          {title}
        </Heading>
        {aside && <span className="ml-auto">{aside}</span>}
      </summary>
      <div className="mt-2 flex flex-col gap-2">{children}</div>
    </>
  );
  return phoneClosed ? (
    <PhoneClosedDetails className={classes}>{body}</PhoneClosedDetails>
  ) : (
    <details open={open} className={classes}>
      {body}
    </details>
  );
}

function Rewards({ detail, rewards, withExperience }: { detail: QuestDetail; rewards: QuestRewards; withExperience: boolean }) {
  const items = rewards.items.filter((entry) => !moneyLabel(entry.id, entry.count));
  const other = rewardPhrases(detail, { ...rewards, items: rewards.items.filter((entry) => moneyLabel(entry.id, entry.count)) }, withExperience);
  return (
    <div className="flex flex-col gap-2">
      {other.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {other.map((phrase) => (
            <li key={phrase} className="border border-line-2 bg-panel px-2.5 py-1.5 text-xs text-ink">
              {phrase}
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && (
        <ul className={`${panel} divide-y divide-raised-2`}>
          {items.map((entry) => (
            <ItemRow key={entry.id} item={detail.items[entry.id]} count={entry.count} />
          ))}
        </ul>
      )}
    </div>
  );
}

function hasRewards(rewards: QuestRewards) {
  return Object.values(rewards).some((entries) => entries.length > 0);
}

function ChainList({ ids, quests, label, level }: { ids: string[]; quests: Record<string, QuestRef>; label: string; level: Level }) {
  const refs = ids.map((id) => quests[id]).filter((quest): quest is QuestRef => Boolean(quest));
  const links = (entries: QuestRef[]) =>
    entries.map((quest) => (
      <li key={quest.id}>
        {quest.slug ? (
          <Link href={`/quests/${quest.slug}`} className={chip}>
            {quest.name}
          </Link>
        ) : (
          <span className={chip}>{quest.name}</span>
        )}
      </li>
    ));
  return (
    <div className="flex flex-col gap-1.5">
      <SubHeading level={level} className="text-3xs font-bold uppercase tracking-widest text-ink-low">
        {label} · {refs.length}
      </SubHeading>
      <ol className="flex flex-wrap gap-1.5">{links(refs.slice(0, MAX_CHAIN_SHOWN))}</ol>
      {refs.length > MAX_CHAIN_SHOWN && (
        <details>
          <summary className="cursor-pointer text-2xs font-bold uppercase tracking-widest text-accent-hi">
            {refs.length - MAX_CHAIN_SHOWN} more
          </summary>
          <ol className="mt-1.5 flex flex-wrap gap-1.5">{links(refs.slice(MAX_CHAIN_SHOWN))}</ol>
        </details>
      )}
    </div>
  );
}

/** Whether the quest can be done on any map: then it names no map, and says "any map" instead. */
export function isAnyMapQuest(detail: QuestDetail) {
  return mapLabels(detail.quest.maps, detail.maps)[0] === ANY_MAP;
}

/** The quest's facts for under its name: trader, level, faction, loyalty, experience, restartable. */
/** The quest's facts for the line under its name; `experience: false` leaves the XP to the rewards. */
export function questMetaParts(detail: QuestDetail, { experience = true }: { experience?: boolean } = {}): string[] {
  const { quest } = detail;
  return [
    quest.trader,
    quest.minPlayerLevel > 1 ? `level ${quest.minPlayerLevel}` : null,
    quest.faction ? `${quest.faction} only` : null,
    isAnyMapQuest(detail) ? "any map" : null,
    ...quest.traderLevels.map((entry) => `${entry.trader} LL${entry.level}`),
    experience && quest.experience > 0 ? `${quest.experience.toLocaleString("en-US")} XP` : null,
    detail.restartable ? "restartable" : null,
  ].filter((part): part is string => Boolean(part));
}

/**
 * The rewards most players look at, short enough to sit beside the trader's name: XP, money and
 * standing ("+0.25 rep" for the quest's own trader, the trader named for any other).
 */
export function basicRewards(detail: QuestDetail): string[] {
  const { quest, rewards } = detail;
  return [
    quest.experience > 0 ? `${quest.experience.toLocaleString("en-US")} XP` : null,
    ...rewards.items.map((entry) => moneyLabel(entry.id, entry.count)),
    ...rewards.traderStanding.map(
      (entry) => `${entry.standing > 0 ? "+" : ""}${entry.standing.toFixed(2)}${entry.trader === quest.trader ? "" : ` ${entry.trader}`} rep`
    ),
  ].filter((part): part is string => Boolean(part));
}

export interface QuestBodyProps {
  detail: QuestDetail;
  wiki: QuestWiki | null;
  /** The quest's Gunsmith build page, when it has one. */
  buildPage: string | null;
  /** Section heading level: 2 on the quest page, 3 under a quest's own heading. */
  level?: Level;
  /** Put before section ids, so several quests can be on one page. */
  idPrefix?: string;
  /**
   * "page" for the quest page. "briefing" for a raid briefing's narrower panel: no written summary
   * or completion box, every section folding away (rewards and what comes before and after start
   * closed), and those two at the end.
   */
  layout?: "page" | "briefing";
}

/**
 * Everything about a quest below its header, as the quest page shows it: summary, completion,
 * objectives (ticked off with the player's progress) with the wiki's pictures, items to hand over,
 * keys, rewards, what comes before and after, and the wiki guide and dialogue. Shared by the quest
 * page and the quest tabs of a raid briefing.
 */
export function QuestBody({ detail, wiki, buildPage, level = 2, idPrefix = "", layout = "page" }: QuestBodyProps) {
  const briefing = layout === "briefing";
  const { quest } = detail;
  const self: QuestRef = { ...detail.quests[quest.id], name: questName(quest) };
  const keys = questKeyGroups(detail);
  const summary = briefing ? [] : questSummary(detail, { buildPage: buildPage !== null });
  const objectives = detail.objectives;
  const images = wiki ? placeWikiImages(wiki.images, objectives, detail.maps) : null;
  const id = (name: string) => `${idPrefix}${name}`;
  const sub = "text-3xs font-bold uppercase tracking-widest";
  // In a briefing every section folds away; they start open but for what comes before and after.
  const fold = briefing ? "open" : undefined;

  const rewardsContent = (
    <>
    {hasRewards(detail.rewards) || quest.experience > 0 ? (
      <Rewards detail={detail} rewards={detail.rewards} withExperience />
    ) : (
      <p className="text-sm text-ink-muted">No rewards listed.</p>
    )}
    {hasRewards(detail.startRewards) && (
      <div className="mt-2 flex flex-col gap-2">
        <SubHeading level={level} className={`${sub} text-ink-low`}>
          On accepting
        </SubHeading>
        <Rewards detail={detail} rewards={detail.startRewards} withExperience={false} />
      </div>
    )}
    </>
  );
  const rewardsSection = briefing ? (
    <Disclosure id={id("rewards")} title="Rewards" level={level}>
      {rewardsContent}
    </Disclosure>
  ) : (
    <Section id={id("rewards")} title="Rewards" level={level}>
      {rewardsContent}
    </Section>
  );

  const beforeAndAfter = (
    <Section id={id("requirements")} title="Before and after" level={level} fold={briefing ? "closed" : undefined}>
      <div className={`${panel} grid grid-cols-1 gap-4 p-3 sm:grid-cols-2`}>
        <div className="flex flex-col gap-1.5">
          <SubHeading level={level} className={`${sub} text-ink-low`}>
            Needs
          </SubHeading>
          {detail.prerequisites.length === 0 && quest.minPlayerLevel <= 1 ? (
            <p className="text-sm text-ink-muted">Nothing: it&apos;s open from the start.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {quest.minPlayerLevel > 1 && <li className="text-sm text-ink">Level {quest.minPlayerLevel}</li>}
              {quest.traderLevels.map((entry) => (
                <li key={entry.trader} className="text-sm text-ink">
                  {entry.trader} loyalty level {entry.level}
                </li>
              ))}
              {detail.prerequisites.map((requirement) =>
                detail.quests[requirement.id] ? (
                  <li key={requirement.id}>
                    <QuestRefLink quest={detail.quests[requirement.id]} note={requirementLabel(requirement.status)} />
                  </li>
                ) : null
              )}
            </ul>
          )}
          {quest.failedBy.length > 0 && (
            <>
              <SubHeading level={level} className={`mt-2 ${sub} text-red-300/80`}>
                Fails if you complete
              </SubHeading>
              <ul className="flex flex-col gap-1.5">
                {quest.failedBy.map((entry) =>
                  detail.quests[entry.id] ? (
                    <li key={entry.id}>
                      <QuestRefLink quest={detail.quests[entry.id]} />
                    </li>
                  ) : null
                )}
              </ul>
            </>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <SubHeading level={level} className={`${sub} text-ink-low`}>
            Leads to
          </SubHeading>
          {detail.unlocks.length === 0 ? (
            <p className="text-sm text-ink-muted">No quest needs this one.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {detail.unlocks.map((entry) =>
                detail.quests[entry.id] ? (
                  <li key={entry.id}>
                    <QuestRefLink
                      quest={detail.quests[entry.id]}
                      note={entry.status.length === 1 && entry.status[0] === "failed" ? "if this one fails" : entry.status.includes("complete") ? undefined : "once started"}
                    />
                  </li>
                ) : null
              )}
            </ul>
          )}
        </div>
      </div>
      {(detail.chain.before.length > detail.prerequisites.length || detail.chain.after.length > detail.unlocks.length) && (
        <div className="mt-2 flex flex-col gap-3">
          {detail.chain.before.length > 0 && <ChainList ids={detail.chain.before} quests={detail.quests} label="Whole chain before, in order" level={level} />}
          {detail.chain.after.length > 0 && <ChainList ids={detail.chain.after} quests={detail.quests} label="Everything it leads to" level={level} />}
        </div>
      )}
    </Section>
  );

  return (
    <>
      {!briefing && (
        <Disclosure id={id("summary")} title="Quest summary" level={level} phoneClosed>
          <div className={`${panel} flex flex-col gap-2 p-4 text-sm leading-relaxed text-ink`}>
            {summary.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </Disclosure>
      )}

      <ItemRundownQuest quest={{ name: quest.name, trader: quest.trader, faction: quest.faction }}>
        <QuestTrackingProvider gameMode={detail.gameMode}>
          {/* A raid briefing marks its quests complete when the raid ends (src/app/components/briefing/end-raid.tsx). */}
          {/* On a phone the quest page puts the objectives, then this, straight under its header (the CSS orders). */}
          {!briefing && <QuestCompletePanel quest={self} names={detail.quests} className="max-sm:-order-1" />}
          {!briefing && buildPage && (
            <Link
              href={buildPage}
              className="group flex items-center gap-3 border border-accent-line bg-accent-deep px-4 py-3 transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex size-9 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
                <Wrench className="h-4 w-4" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs font-bold uppercase tracking-widest text-ink-title group-hover:text-accent-hi">
                  Gunsmith build &amp; requirements
                </span>
                <span className="text-xs text-ink-mid">
                  See the stat requirements, required parts, live prices and build guide, and open it in the gun builder.
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          )}
          <Section
            id={id("objectives")}
            title="Objectives"
            level={level}
            fold={fold}
            className={briefing ? undefined : "max-sm:-order-2"}
            aside={
              briefing &&
              buildPage && (
                <Link href={buildPage} className="text-2xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline">
                  Ready build for this quest
                </Link>
              )
            }
          >
            {objectives.length > 0 ? (
              <ObjectiveChecklist questId={detail.quest.id} objectives={objectives} items={detail.items} maps={detail.maps} images={images?.objectives} />
            ) : (
              <p className="border border-dashed border-line-2 p-4 text-sm text-ink-muted">tarkov.dev lists no objectives for this quest.</p>
            )}
            {images && <WikiImageStrip groups={images.strip} />}
          </Section>

          {quest.needs.length > 0 && (
            <Section id={id("items")} title="Items to hand over" level={level} fold={fold} aside={<span className="text-3xs uppercase tracking-widest text-ink-dim">Buy price</span>}>
              <ItemsNeeded detail={detail} />
            </Section>
          )}

          {keys.length > 0 && (
            <Section id={id("keys")} title="Keys" level={level} fold={fold}>
              <div className="flex flex-col gap-2">
                {keys.map((group) => (
                  <div key={group.map ?? "any"} className="flex flex-col gap-1">
                    {group.map && detail.maps[group.map] && <span className={`${sub} text-ink-low`}>{detail.maps[group.map].name}</span>}
                    <ul className={`${panel} divide-y divide-raised-2`}>
                      {group.ids.map((key) => (
                        <ItemRow key={key} item={detail.items[key]} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {!briefing && rewardsSection}

          {!briefing && beforeAndAfter}

          {wiki && wiki.guide.length > 0 ? (
            <Section id={id("guide")} title="Wiki guide" level={level} fold={fold}>
              <div className={`${panel} p-4`}>
                <WikiSections sections={wiki.guide} />
                <WikiCredit wiki={wiki} />
              </div>
            </Section>
          ) : (
            <Section id={id("guide")} title="Wiki guide" level={level} fold={fold}>
              <p className="border border-dashed border-line-2 p-4 text-sm text-ink-muted">
                {wiki ? "The wiki has no guide for this quest yet." : "The wiki has no page for this quest; it may have been removed from the game."}
                {detail.wikiLink && (
                  <>
                    {" "}
                    <a href={detail.wikiLink} target="_blank" rel="noopener noreferrer" className="text-accent-hi underline underline-offset-2">
                      Check the wiki
                    </a>
                    .
                  </>
                )}
              </p>
            </Section>
          )}
          {wiki && wiki.dialogue.length > 0 && (
            <Disclosure id={id("dialogue")} title="Dialogue" level={level}>
              <div className={`${panel} p-4`}>
                <WikiSections sections={wiki.dialogue} />
                <WikiCredit wiki={wiki} />
              </div>
            </Disclosure>
          )}

          {briefing && rewardsSection}
          {briefing && beforeAndAfter}
        </QuestTrackingProvider>
      </ItemRundownQuest>
    </>
  );
}
