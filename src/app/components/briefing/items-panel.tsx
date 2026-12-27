"use client";

import { Rubles } from "@/app/lib/currency";
import { moneyLabel } from "@/app/lib/quests/shopping-list";
import type { PricedQuestItem, QuestDetail } from "@/app/lib/quests/types";
import { ItemRow } from "@/app/components/quests/quest-items";
import { Badge } from "@/app/components/quests/quest-bits";
import { questKeysOn } from "./quest-panel";

interface Needed {
  id: string;
  item: PricedQuestItem | undefined;
  count: number;
  foundInRaid: boolean;
  quests: string[];
}

/**
 * What a raid's quests take, added up: each item once with its total count, the quests that want
 * it, and what buying it all would cost. Choices ("any one of these") and money are left out of
 * the total, as there's no single item to price.
 */
export function raidShoppingList(details: readonly QuestDetail[]) {
  const items = new Map<string, Needed>();
  const choices: { quest: string; label: string; count: number }[] = [];
  for (const detail of details) {
    for (const need of detail.quest.needs) {
      if (need.items.length !== 1 || need.alternatives !== undefined) {
        choices.push({ quest: detail.quest.name, label: need.label ?? "Any one of several items", count: need.count });
        continue;
      }
      const id = need.items[0];
      if (moneyLabel(id, need.count)) continue;
      const entry = items.get(id) ?? { id, item: detail.items[id], count: 0, foundInRaid: false, quests: [] };
      entry.count += need.count;
      entry.foundInRaid ||= need.foundInRaid;
      if (!entry.quests.includes(detail.quest.name)) entry.quests.push(detail.quest.name);
      items.set(id, entry);
    }
  }
  const list = [...items.values()].sort((a, b) => (b.item?.buy?.price ?? 0) * b.count - (a.item?.buy?.price ?? 0) * a.count);
  const total = list.reduce((sum, entry) => sum + (entry.item?.buy ? entry.item.buy.price * entry.count : 0), 0);
  return { items: list, choices, total };
}

/** Every key the raid's quests need on this map, once. */
function raidKeys(details: readonly QuestDetail[], mapKey: string) {
  const keys = new Map<string, { item: PricedQuestItem | undefined; quests: string[] }>();
  for (const detail of details) {
    for (const id of questKeysOn(detail, mapKey)) {
      const entry = keys.get(id) ?? { item: detail.items[id], quests: [] };
      entry.quests.push(detail.quest.name);
      keys.set(id, entry);
    }
  }
  return [...keys.entries()];
}

const heading = "text-3xs font-bold uppercase tracking-widest text-accent-hi";

/** The raid's keys and items to bring, priced: the tab that replaces keeping a price checker open. */
export function ItemsPanel({ details, mapKey }: { details: readonly QuestDetail[]; mapKey: string }) {
  const { items, choices, total } = raidShoppingList(details);
  const keys = raidKeys(details, mapKey);
  if (details.length === 0) {
    return <p className="m-4 border border-dashed border-line-2 p-4 text-sm text-ink-muted">Add quests to see the keys and items they need.</p>;
  }
  return (
    <div className="flex flex-col gap-5 p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-black uppercase tracking-wider text-ink-title">Keys and items</h2>
        <p className="text-xs text-ink-muted">
          For {details.length} quest{details.length === 1 ? "" : "s"}, with the cheapest place to buy each.
        </p>
      </header>

      <section className="flex flex-col gap-2">
        <h3 className={heading}>Keys for this map · {keys.length}</h3>
        {keys.length === 0 ? (
          <p className="text-sm text-ink-muted">None of these quests needs a key here.</p>
        ) : (
          <ul className="divide-y divide-raised-2 border border-line bg-panel">
            {keys.map(([id, entry]) => (
              <ItemRow key={id} item={entry.item} badge={<span className="text-2xs text-ink-low">{entry.quests.join(", ")}</span>} />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className={heading}>Items to hand over · {items.length}</h3>
          {total > 0 && (
            <span className="text-xs text-ink-muted">
              About {Rubles.format(total)} to buy it all
              {items.some((entry) => entry.item?.buy?.foreign) ? ", flea prices at what traders charge for the currency" : ""}
            </span>
          )}
        </div>
        {items.length === 0 ? (
          <p className="text-sm text-ink-muted">These quests don&apos;t need items handed over.</p>
        ) : (
          <ul className="divide-y divide-raised-2 border border-line bg-panel">
            {items.map((entry) => (
              <ItemRow
                key={entry.id}
                item={entry.item}
                count={entry.count}
                badge={
                  <>
                    {entry.foundInRaid && <Badge title="Found in raid: bought copies won't count">FIR</Badge>}
                    <span className="text-2xs text-ink-low">{entry.quests.join(", ")}</span>
                  </>
                }
              />
            ))}
          </ul>
        )}
        {choices.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-ink-muted">
            {choices.map((choice, index) => (
              <li key={index}>
                {choice.quest}: ×{choice.count} {choice.label.toLowerCase()} (see the quest&apos;s tab)
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
