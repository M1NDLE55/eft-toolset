import type { ReactNode } from "react";
import { formatMoney, Rubles } from "@/app/lib/currency";
import { moneyLabel } from "@/app/lib/quests/shopping-list";
import type { PricedQuestItem, QuestDetail } from "@/app/lib/quests/types";
import { ItemImage, ItemLink } from "./items-needed-view";
import { Badge, panel } from "./quest-bits";

/** The cheapest place to buy an item, or "Loot only". */
export function Price({ item }: { item: PricedQuestItem | undefined }) {
  if (!item?.buy) return <span className="text-3xs text-ink-low">Loot only</span>;
  return (
    <span className="flex flex-col items-end">
      <span className="tabular-nums text-ink-strong" title={item.buy.foreign ? `About ${Rubles.format(item.buy.price)} at the traders' rate` : undefined}>
        {item.buy.foreign ? formatMoney(item.buy.foreign.amount, item.buy.foreign.currency) : Rubles.format(item.buy.price)}
      </span>
      <span className="text-3xs text-ink-low">{item.buy.vendor === "Flea Market" ? "Flea" : item.buy.vendor}</span>
    </span>
  );
}

/** One item with its count and buy price. */
export function ItemRow({ item, count, badge }: { item: PricedQuestItem | undefined; count?: number; badge?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2 hover:bg-accent-deep">
      <ItemImage item={item} />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
        <ItemLink item={item} />
        {badge}
      </span>
      {count !== undefined && <span className="shrink-0 font-semibold tabular-nums text-ink-title">×{count.toLocaleString("en-US")}</span>}
      <span className="w-24 shrink-0 text-right text-sm">
        <Price item={item} />
      </span>
    </li>
  );
}

/** The items a quest takes (its required objectives' hand-overs), priced. */
export function ItemsNeeded({ detail }: { detail: QuestDetail }) {
  return (
    <ul className={`${panel} divide-y divide-raised-2`}>
      {detail.quest.needs.map((need) => {
        const key = need.objectives.join("-");
        const fir = need.foundInRaid ? <Badge>FIR</Badge> : null;
        if (need.items.length === 1 && need.alternatives === undefined) {
          const id = need.items[0];
          const money = moneyLabel(id, need.count);
          if (money) {
            return (
              <li key={key} className="flex items-center gap-3 px-3 py-2">
                <ItemImage item={detail.items[id]} />
                <span className="flex-1 text-sm text-ink">Hand over money</span>
                <span className="font-semibold tabular-nums text-ink-title">{money}</span>
              </li>
            );
          }
          return <ItemRow key={key} item={detail.items[id]} count={need.count} badge={fir} />;
        }
        const shown = need.items.slice(0, 12);
        const more = Math.max(need.alternatives ?? 0, need.items.length) - shown.length;
        return (
          <li key={key} className="flex flex-col gap-1 px-3 py-2">
            <span className="flex flex-wrap items-center gap-2 text-sm text-ink">
              <span className="font-semibold tabular-nums text-ink-title">×{need.count}</span>
              {fir}
              {need.label ?? "Any one of these"}
            </span>
            {shown.length > 0 && (
              <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                Any of:
                {shown.map((id) => (
                  <ItemLink key={id} item={detail.items[id]} className="text-ink-soft underline-offset-2 hover:text-ink-title hover:underline" />
                ))}
                {more > 0 && <span>and {more} more</span>}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
