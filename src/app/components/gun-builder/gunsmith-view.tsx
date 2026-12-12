"use client";

import { ArrowLeft, ArrowRight, Award, Check, CircleHelp, ClipboardList, Cog, Lightbulb, ShieldCheck, X } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { BuildPartsSection } from "@/app/components/gun-builder/build-parts";
import { OpenInBuilderLink } from "@/app/components/gun-builder/open-in-builder-link";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { ItemNameLink, liveModeNote } from "@/app/components/reference/guide-primitives";
import { WikiImages } from "@/app/components/quests/wiki-images";
import { WikiCredit } from "@/app/components/wiki/wiki-text";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import type { GameMode } from "@/components/game-mode/mode";
import { Rubles } from "@/app/lib/currency";
import type {
  GunsmithObjectiveView,
  GunsmithTaskSummary,
  GunsmithTaskView,
  GunsmithWikiView,
} from "@/app/lib/builds/gunsmith-pages";
import type { QuestWikiPageImage } from "@/app/lib/wiki/quest-wiki";
import { GUNSMITH_HUB_NAME, UNCHECKED_HINTS, formatRequirement } from "@/app/lib/seo/gunsmith";
import { PageHeader, PageMedia, SECTION_HEADING } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS_BADGES = {
  pass: { Icon: Check, label: "Meets", tone: "border-emerald-900/60 bg-emerald-950/40 text-emerald-300" },
  fail: { Icon: X, label: "Short", tone: "border-red-900/60 bg-red-950/40 text-red-300" },
  unknown: { Icon: CircleHelp, label: "In game", tone: "border-amber-900/60 bg-amber-950/40 text-amber-300" },
};

function StatusBadge({ status }: { status: keyof typeof STATUS_BADGES }) {
  const { Icon, label, tone } = STATUS_BADGES[status];
  return (
    <span className={cn("inline-flex items-center gap-1 border px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wider sm:text-4xs", tone)}>
      <Icon aria-hidden className="h-3 w-3" />
      {label}
    </span>
  );
}

/** A previous/next card in the "Continue Gunsmith" nav. */
function NeighbourLink({ task, direction }: { task: GunsmithTaskSummary; direction: "previous" | "next" }) {
  const next = direction === "next";
  const Arrow = next ? ArrowRight : ArrowLeft;
  const arrow = <Arrow className="h-4 w-4 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden />;
  return (
    <Link
      href={`/gun-builder/gunsmith/${task.slug}`}
      className={cn(
        "group flex items-center gap-2.5 border border-line bg-panel p-3 transition-colors hover:border-accent hover:bg-accent-deep",
        next && "justify-between text-right"
      )}
    >
      {!next && arrow}
      <span className={cn("flex min-w-0 flex-col", next && "flex-1")}>
        <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{next ? "Next" : "Previous"}</span>
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink-strong group-hover:text-ink-title">
          {task.name}
        </span>
      </span>
      {next && arrow}
    </Link>
  );
}

/** Where the build comes from, so players can tell the wiki's tested build from one the gun builder worked out. */
function BuildSourceNote({ objective }: { objective: GunsmithObjectiveView }) {
  if (!objective.buildSource) return null;
  const wiki = objective.buildSource === "wiki";
  const hadWikiList = Boolean(objective.partSources && Object.keys(objective.partSources).length > 0);
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 border px-2 py-1 text-3xs font-bold uppercase tracking-widest",
          wiki ? "border-emerald-800/70 bg-emerald-950/40 text-emerald-300" : "border-line-2 bg-raised text-ink-soft"
        )}
      >
        {wiki ? <ShieldCheck aria-hidden className="h-3.5 w-3.5" /> : <Cog aria-hidden className="h-3.5 w-3.5" />}
        {wiki ? "Wiki-verified build" : "Optimiser build"}
      </span>
      <p className="min-w-0 flex-1 basis-56 text-xs leading-snug text-ink-muted">
        {wiki
          ? "The EFT Wiki's tested parts list, priced with live trader and flea market prices."
          : hadWikiList
            ? "The wiki's parts list no longer meets every requirement, so the gun builder worked this one out from trader and flea market parts."
            : "Worked out by the gun builder from trader and flea market parts, then checked against every requirement."}
      </p>
    </div>
  );
}

/** The wiki's notes: the base weapon to buy, what to take off, what to check before handing it in. */
function BuildNotes({ wiki, showCredit = true }: { wiki: GunsmithWikiView; showCredit?: boolean }) {
  return (
    <section aria-labelledby="gunsmith-notes" className="border border-accent-line bg-accent-deep p-4">
      <h2 id="gunsmith-notes" className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-accent-hi">
        <Lightbulb aria-hidden className="h-4 w-4 shrink-0" />
        Build notes &amp; gotchas
      </h2>
      <ul className="mt-3 flex flex-col gap-2">
        {wiki.notes.map((note, index) => (
          <li key={index} className="flex gap-2.5 text-sm leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
            <span aria-hidden className="mt-[0.6em] h-1.5 w-1.5 shrink-0 bg-accent" />
            <span className="min-w-0">{note}</span>
          </li>
        ))}
      </ul>
      {showCredit && <WikiCredit wiki={wiki} />}
    </section>
  );
}

const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

function imageCaption(image: QuestWikiPageImage) {
  if (image.caption) return image.caption;
  if (/insp/i.test(image.file)) return "Inspect view";
  if (/mod/i.test(image.file)) return "Modding screen";
  return null;
}

/**
 * The wiki's pictures, one group per weapon for a task with several (matched on the weapon's name in the
 * file name, "GS21_Insp_M700.png"); the rest in a group of their own.
 */
export function gunsmithImageGroups(images: QuestWikiPageImage[], weapons: { shortName: string }[]) {
  const captioned = images.map((image) => ({ ...image, caption: imageCaption(image) }));
  if (weapons.length < 2) return captioned.length ? [{ label: null, images: captioned }] : [];
  const keys = weapons.map((weapon) => {
    const key = nameKey(weapon.shortName);
    const digits = (weapon.shortName.match(/\d{3,}/g) ?? []).filter((run) => run.length >= 3);
    return { key, digits };
  });
  const groups: { label: string | null; images: QuestWikiPageImage[] }[] = weapons.map((weapon) => ({
    label: weapon.shortName,
    images: [],
  }));
  const rest: QuestWikiPageImage[] = [];
  for (const image of captioned) {
    const file = nameKey(image.file);
    const index = keys.findIndex(({ key, digits }) => (key && file.includes(key)) || digits.some((run) => file.includes(run)));
    (index >= 0 ? groups[index].images : rest).push(image);
  }
  return [...groups, { label: groups.some((group) => group.images.length) ? "More" : null, images: rest }].filter(
    (group) => group.images.length > 0
  );
}

function ReferenceScreenshots({ wiki, objectives }: { wiki: GunsmithWikiView; objectives: GunsmithObjectiveView[] }) {
  const groups = gunsmithImageGroups(
    wiki.images,
    objectives.map((objective) => objective.weapon)
  );
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="gunsmith-screenshots" className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1">
        <h2 id="gunsmith-screenshots" className={SECTION_HEADING}>
          Reference screenshots
        </h2>
        <p className="text-xs text-ink-muted">
          The wiki&apos;s finished build in the inspect view and modding screen: tap one to enlarge it and compare before
          you hand the weapon in.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        {groups.map((group, index) => (
          <WikiImages
            key={`${group.label ?? ""}-${index}`}
            images={group.images}
            title={group.label ?? undefined}
            gridClassName="grid-cols-1 sm:grid-cols-2"
            sizes="(min-width: 640px) 384px, 100vw"
          />
        ))}
      </div>
      <WikiCredit wiki={wiki} />
    </section>
  );
}

function ObjectiveSection({
  objective,
  taskName,
  several,
}: {
  objective: GunsmithObjectiveView;
  taskName: string;
  several: boolean;
}) {
  const { weapon, build } = objective;
  const anchor = several ? `-${weapon.id}` : "";
  const recoilSum =
    build && build.recoilVertical !== null && build.recoilHorizontal !== null
      ? Math.round((build.recoilVertical + build.recoilHorizontal) * 100) / 100
      : null;

  return (
    <div className="flex flex-col gap-6">
      {several && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
          <h2 className="flex items-center gap-3 text-lg font-black uppercase tracking-widest text-ink-title">
            {weapon.gridImageLink && (
              <span className="flex h-10 w-18 items-center justify-center border border-line bg-well">
                <Image src={weapon.gridImageLink} alt="" width={72} height={40} className="max-h-9 w-auto object-contain p-0.5" />
              </span>
            )}
            {weapon.shortName}
          </h2>
          {weapon.slug && (
            <Link
              href={`/gun-builder/best/${weapon.slug}`}
              className="inline-flex items-center gap-1.5 text-3xs font-bold uppercase tracking-widest text-ink-muted hover:text-accent-hi max-sm:min-h-10 max-sm:border max-sm:border-line-2 max-sm:px-3"
            >
              <Award className="h-3.5 w-3.5" aria-hidden />
              Best {weapon.shortName} builds
            </Link>
          )}
        </div>
      )}

      <BuildSourceNote objective={objective} />

      {/* KPI summary strip when solved */}
      {build && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Ergonomics", build.ergonomics === null ? "—" : String(Math.round(build.ergonomics * 10) / 10)],
            ["Recoil sum", recoilSum === null ? "—" : String(recoilSum)],
            ["Weight", `${build.weight.toFixed(2)} kg`],
            ["Estimated cost", build.costRUB === null ? "—" : Rubles.format(build.costRUB)],
          ].map(([label, value], index) => (
            <div
              key={label}
              className={cn(
                "flex flex-col gap-0.5 border p-3",
                index === 3 ? "border-accent-line bg-accent-deep" : "border-line bg-panel"
              )}
            >
              <dt className="text-3xs font-bold uppercase tracking-widest text-ink-low">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-title">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* Requirements check table + Must include */}
      <section aria-labelledby={`requirements${anchor}`} className="flex flex-col gap-2.5">
        <h2 id={`requirements${anchor}`} className={SECTION_HEADING}>
          {weapon.shortName} requirements
        </h2>
        <div className="overflow-x-auto border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-raised text-left text-3xs uppercase tracking-widest text-ink-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-bold">Requirement</th>
                <th scope="col" className="hidden px-3 py-2 font-bold sm:table-cell">Needs</th>
                <th scope="col" className="px-3 py-2 text-right font-bold">{build ? "This build" : "Closest"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-raised-2">
              <tr>
                <th scope="row" className="px-3 py-2 text-left font-normal text-ink">Weapon</th>
                <td className="px-3 py-2 sm:col-span-2" colSpan={2}>
                  <ItemNameLink name={weapon.name} slug={weapon.slug} className="font-medium text-ink-strong" />
                </td>
              </tr>
              {objective.checks.map((check) => (
                <tr key={check.name} className="hover:bg-accent-deep">
                  <th scope="row" className="px-3 py-2 text-left font-normal text-ink">
                    <span className="block">{check.label}</span>
                    <span className="mt-0.5 block text-xs text-ink-muted sm:hidden">
                      Needs {formatRequirement(check)}
                    </span>
                    {check.status === "unknown" && UNCHECKED_HINTS[check.name] && (
                      <span className="mt-0.5 block text-2xs text-ink-muted">{UNCHECKED_HINTS[check.name]}</span>
                    )}
                  </th>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-ink-mid sm:table-cell">{formatRequirement(check)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="flex items-center justify-end gap-2 tabular-nums text-ink-strong">
                      <span>{check.actual === null ? "—" : `${check.actual}${check.unit}`}</span>
                      <StatusBadge status={check.status} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(objective.requiredParts.length > 0 || objective.requiredCategories.length > 0) && (
          <div className="flex flex-col gap-2 border border-line bg-panel p-3">
            <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">Must include</span>
            <ul className="flex flex-wrap gap-1.5">
              {objective.requiredParts.map((part) => (
                <li key={part.name}>
                  {part.slug ? (
                    <ItemRundownLink
                      item={{ name: part.name, normalizedName: part.slug }}
                      className="inline-block border border-accent-line bg-accent-wash px-2.5 py-1 text-xs text-ink-strong max-sm:inline-flex max-sm:min-h-10 max-sm:items-center max-sm:px-3 transition-colors hover:border-accent hover:text-ink-title"
                    >
                      {part.name}
                    </ItemRundownLink>
                  ) : (
                    <span className="inline-block border border-line-2 bg-base px-2.5 py-1 text-xs text-ink max-sm:inline-flex max-sm:min-h-10 max-sm:items-center max-sm:px-3">{part.name}</span>
                  )}
                </li>
              ))}
              {objective.requiredCategories.map((category) => (
                <li key={category}>
                  <span className="inline-block border border-line-2 bg-base px-2.5 py-1 text-xs text-ink-soft max-sm:inline-flex max-sm:min-h-10 max-sm:items-center max-sm:px-3">
                    Any {category.toLowerCase()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Solved build parts or fallback */}
      {build ? (
        <BuildPartsSection
          id={`build${anchor}`}
          title={`${weapon.shortName} parts list for ${taskName}`}
          build={build}
          partSources={objective.partSources}
        />
      ) : (
        <section className="flex flex-col gap-3 border border-amber-900/50 bg-panel p-4 text-sm">
          <h2 className="font-semibold text-ink-title">No ready build yet</h2>
          <p className="text-ink-mid">
            We couldn&apos;t find a build from traders and the flea market that meets every requirement automatically
            {objective.missingParts.length > 0 && `: the closest attempt still lacks ${objective.missingParts.join(", ")}`}
            {objective.missingCategories.length > 0 &&
              `${objective.missingParts.length ? " and" : ":"} any ${objective.missingCategories.join(", ").toLowerCase()}`}
            . The table above shows the closest attempt. Start from the weapon with the required parts installed and finish it in
            the gun builder.
          </p>
          <div>
            <Button asChild size="sm">
              <OpenInBuilderLink href={objective.start.shareHref}>
                Start this build in the gun builder
                <ArrowRight aria-hidden className="h-3.5 w-3.5" />
              </OpenInBuilderLink>
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

export function GunsmithView({
  gameMode,
  slug,
  view,
  previous,
  next,
}: {
  gameMode: GameMode;
  slug: string;
  view: GunsmithTaskView;
  previous: GunsmithTaskSummary | null;
  next: GunsmithTaskSummary | null;
}) {
  const { switching, current } = useServerModeSync(gameMode);
  const { task } = view;
  const several = view.objectives.length > 1;
  const firstObj = view.objectives[0];
  const primaryHref = !several && firstObj ? (firstObj.build?.shareHref ?? firstObj.start.shareHref) : null;
  const primaryLabel = !several && firstObj?.build ? "Open in gun builder" : "Start in gun builder";
  const wiki = view.wiki ?? null;
  const showsPartSources = view.objectives.some(
    (objective) => objective.build && objective.partSources && Object.keys(objective.partSources).length > 0
  );
  const hasNotes = Boolean(wiki && wiki.notes.length > 0);
  const hasImages = Boolean(wiki && wiki.images.length > 0);
  // The licence wants a credit wherever the wiki's content shows: the notes and screenshots carry their own.
  const creditBelow = Boolean(wiki && showsPartSources && !hasNotes && !hasImages);

  return (
    <div className={cn("flex flex-col gap-7 transition-opacity", switching && "opacity-50")} aria-busy={switching}>
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/gun-builder" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
              Gun builder
            </Link>
            {" / "}
            <Link href="/gun-builder/gunsmith" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
              {GUNSMITH_HUB_NAME}
            </Link>
          </nav>
        }
        title={`${task.name} build`}
        media={
          !several &&
          firstObj?.weapon.gridImageLink && (
            <PageMedia className="border border-line bg-well">
              <Image
                src={firstObj.weapon.gridImageLink}
                alt=""
                width={112}
                height={64}
                className="max-h-14 w-auto object-contain p-1"
              />
            </PageMedia>
          )
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/quests/${slug}`}>
                <ClipboardList aria-hidden />
                Quest guide
              </Link>
            </Button>
            {primaryHref && (
              <Button asChild variant={firstObj?.build ? "default" : "outline"}>
                <OpenInBuilderLink href={primaryHref}>
                  {primaryLabel}
                  <ArrowRight aria-hidden />
                </OpenInBuilderLink>
              </Button>
            )}
          </>
        }
        meta={
          <p>
            {[
              task.trader,
              task.minPlayerLevel > 0 ? `Level ${task.minPlayerLevel}` : null,
              task.faction ? `${task.faction} only` : null,
              liveModeNote(switching, current, view.gameMode),
            ]
              .filter(Boolean)
              .join(" · ")}
            {task.wikiLink && (
              <>
                {" · "}
                <a href={task.wikiLink} rel="noopener noreferrer" target="_blank" className="text-accent-hi underline-offset-2 hover:underline max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
                  Wiki
                </a>
              </>
            )}
          </p>
        }
      />

      {wiki && hasNotes && <BuildNotes wiki={wiki} showCredit={!hasImages} />}

      {view.objectives.map((objective) => (
        <ObjectiveSection key={objective.weapon.id} objective={objective} taskName={task.name} several={several} />
      ))}

      {wiki && hasImages && <ReferenceScreenshots wiki={wiki} objectives={view.objectives} />}
      {wiki && creditBelow && <WikiCredit wiki={wiki} />}

      {(previous || next) && (
        <nav aria-label="More Gunsmith builds" className="flex flex-col gap-3">
          <h2 className={SECTION_HEADING}>Continue Gunsmith</h2>
          <div className={cn("grid grid-cols-1 gap-2", previous && next ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            {previous && <NeighbourLink task={previous} direction="previous" />}
            <Link
              href="/gun-builder/gunsmith"
              className="flex items-center justify-center border border-line-2 bg-base p-3 text-xs font-bold uppercase tracking-widest text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
            >
              All Gunsmith builds
            </Link>
            {next && <NeighbourLink task={next} direction="next" />}
          </div>
        </nav>
      )}
    </div>
  );
}
