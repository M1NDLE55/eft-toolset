import { Check } from "lucide-react";
import type { KnightVisualQuest, KnightVisualQuestProgress } from "@/app/lib/knight/api-types";
import { Badge, STATE_LABEL, StatePill } from "@/app/components/quests/quest-bits";
import type { QuestState } from "@/app/lib/quests/availability";
import { cn } from "@/lib/utils";
import { OutLink, VisualCard, eyebrowClass, headerLinkClass, nameLinkClass } from "./shared";

const isQuestState = (state: string | undefined): state is QuestState => Boolean(state && state in STATE_LABEL);

/** A quest: who gives it, where, its badges, the objective checklist and the items to hand in. */
export function QuestCard({ visual }: { visual: KnightVisualQuest }) {
  const objectives = visual.objectives ?? [];
  const done = objectives.filter((objective) => objective.done).length;
  const meta = [visual.trader, typeof visual.minLevel === "number" && visual.minLevel > 0 ? `Lvl ${visual.minLevel}+` : null, visual.maps?.length ? visual.maps.join(", ") : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <VisualCard
      kind="quest"
      eyebrow={visual.trader ? `Quest · ${visual.trader}` : "Quest"}
      title={
        <OutLink href={visual.url} className={nameLinkClass} arrow={false}>
          {visual.name}
        </OutLink>
      }
      subtitle={meta || undefined}
      actions={
        <>
          {isQuestState(visual.state) && <StatePill state={visual.state} />}
          {visual.kappa && <Badge title="Needed for the Kappa container">Kappa</Badge>}
          {visual.lightkeeper && <Badge title="Needed for Lightkeeper">LK</Badge>}
          {visual.faction && <Badge tone="plain">{visual.faction}</Badge>}
        </>
      }
      footer={
        visual.url ? (
          <OutLink href={visual.url} className={cn(headerLinkClass, "ml-auto")} arrow={false}>
            Quest page →
          </OutLink>
        ) : undefined
      }
    >
      {objectives.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={eyebrowClass}>
            Objectives · {done}/{objectives.length}
          </span>
          <ul className="flex flex-col gap-1" aria-label="Objectives">
            {objectives.map((objective, index) => (
              <li key={index} className="flex items-start gap-2" data-done={objective.done ? "true" : "false"}>
                <span
                  className={cn(
                    "mt-0.5 flex size-3.5 shrink-0 items-center justify-center border",
                    objective.done ? "border-emerald-700 bg-emerald-950/50 text-emerald-300" : "border-line-2 bg-base/40"
                  )}
                  aria-hidden
                >
                  {objective.done && <Check className="size-2.5" />}
                </span>
                <span className={cn("leading-snug", objective.done ? "text-ink-muted line-through decoration-ink-faint" : "text-ink-body")}>
                  <span className="sr-only">{objective.done ? "Done: " : "Open: "}</span>
                  {objective.description}
                  {objective.optional && <span className="ml-1 text-3xs uppercase tracking-wider text-ink-faint">optional</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {visual.neededItems && visual.neededItems.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={eyebrowClass}>Hand in</span>
          <ul className="flex flex-wrap gap-1.5">
            {visual.neededItems.map((item, index) => (
              <li key={`${item.name}-${index}`} className="inline-flex items-center gap-1.5 border border-line-2 bg-base/40 px-2 py-0.5 text-ink-soft">
                <span className="font-semibold tabular-nums text-ink-strong">{item.count}×</span>
                {item.name}
                {item.fir && <Badge title="Must be found in raid">FIR</Badge>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </VisualCard>
  );
}

function ProgressBar({ label, done, total, tone = "accent" }: { label: string; done: number; total: number; tone?: "accent" | "good" }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="flex flex-col gap-1" data-progress={label}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ink-muted">{label}</span>
        <span className="tabular-nums text-ink-soft">
          <strong className="font-semibold text-ink-title">{done}</strong>/{total}
          <span className="ml-1.5 text-ink-faint">{Math.round(share * 100)}%</span>
        </span>
      </div>
      <span
        className="block h-[5px] overflow-hidden bg-line"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <span className={cn("block h-full", tone === "good" ? "bg-emerald-400" : "bg-accent")} style={{ width: `${share * 100}%` }} />
      </span>
    </div>
  );
}

/** Where the player stands: level and faction, quests done, Kappa, and what they can take next. */
export function QuestProgressCard({ visual }: { visual: KnightVisualQuestProgress }) {
  const who = [typeof visual.level === "number" ? `Lvl ${visual.level}` : null, visual.faction].filter(Boolean).join(" · ");
  const shown = visual.availableQuests.slice(0, 6);
  return (
    <VisualCard
      kind="quest_progress"
      eyebrow="Quest progress"
      title={who || "Your progress"}
      subtitle={
        typeof visual.availableCount === "number"
          ? `${visual.availableCount} available now${typeof visual.objectivesDoneCount === "number" && visual.objectivesDoneCount > 0 ? ` · ${visual.objectivesDoneCount} objectives ticked` : ""}`
          : undefined
      }
      actions={
        visual.url ? (
          <OutLink href={visual.url} className={headerLinkClass} arrow={false}>
            Quests →
          </OutLink>
        ) : undefined
      }
    >
      {typeof visual.totalCount === "number" && visual.totalCount > 0 ? (
        <ProgressBar label="Quests done" done={visual.completedCount} total={visual.totalCount} />
      ) : (
        <p className="text-ink-muted">
          <strong className="font-semibold text-ink-title">{visual.completedCount}</strong> quests done
        </p>
      )}
      {typeof visual.kappaTotal === "number" && visual.kappaTotal > 0 && (
        <ProgressBar label="Kappa quests" done={visual.kappaDone ?? 0} total={visual.kappaTotal} tone="good" />
      )}
      {shown.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={eyebrowClass}>Up next</span>
          <ul className="flex flex-col divide-y divide-line/50 border border-line/50 bg-base/30">
            {shown.map((quest, index) => (
              <li key={`${quest.name}-${index}`} className="flex min-w-0 items-center gap-2 px-2 py-1 transition-colors hover:bg-raised/50">
                <span className="truncate font-medium text-ink-strong">
                  {visual.url ? (
                    <OutLink href={visual.url} className={nameLinkClass} arrow={false}>
                      {quest.name}
                    </OutLink>
                  ) : (
                    quest.name
                  )}
                </span>
                <span className="ml-auto truncate text-3xs text-ink-faint">{[quest.trader, quest.maps?.join(", ")].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
          {visual.availableQuests.length > shown.length && (
            <span className="text-3xs text-ink-faint">+{visual.availableQuests.length - shown.length} more available</span>
          )}
        </div>
      )}
    </VisualCard>
  );
}
