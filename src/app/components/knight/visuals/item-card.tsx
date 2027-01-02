import { Package } from "lucide-react";
import type { KnightVisualItem, KnightVisualItemList, KnightVisualItemListRow } from "@/app/lib/knight/api-types";
import { formatMoney } from "@/app/lib/currency";
import { cn } from "@/lib/utils";
import { ChangePill, OutLink, Pill, SnapshotTag, Thumb, VisualCard, eyebrowClass, has, headerLinkClass, nameLinkClass, rub } from "./shared";

/** For an item that no count covers but a quest only the wiki has so far mentions. */
function CheckQuestsPill({ quests }: { quests: string[] }) {
  return (
    <Pill tone="gold" title={`Mentioned in ${quests.join(", ")}, only on the wiki so far`}>
      Check quests
    </Pill>
  );
}

/** Keep (with how many found in raid) when open quests need the item; else "check quests" or, when progress is known, "not needed". */
function KeepBadge({ neededTotal, neededFir, progressKnown, quests, wikiQuests }: { neededTotal?: number; neededFir?: number; progressKnown?: boolean; quests?: string[]; wikiQuests?: string[] }) {
  if (neededTotal && neededTotal > 0) {
    const fir = neededFir && neededFir > 0;
    return (
      <Pill tone="gold" title={quests?.length ? `Needed for ${quests.join(", ")}` : "Needed for open quests"}>
        Keep · {fir ? `${neededFir} FIR` : neededTotal}
      </Pill>
    );
  }
  if (wikiQuests?.length) return <CheckQuestsPill quests={wikiQuests} />;
  if (progressKnown) {
    return (
      <Pill tone="plain" title="None of your open quests need it" className="normal-case tracking-normal text-ink-dim">
        Not needed for open quests
      </Pill>
    );
  }
  return null;
}

/** Flea net against the best trader, as two bars on one scale; the better one lit. */
function SellComparison({ visual }: { visual: KnightVisualItem }) {
  const rows = [
    { key: "flea", label: "Flea net", value: visual.fleaNetRUB, note: has(visual.fleaFeeRUB) && visual.fleaFeeRUB > 0 ? `after ${rub(visual.fleaFeeRUB)} fee` : undefined },
    { key: "trader", label: visual.bestTraderName || "Best trader", value: visual.bestTraderRUB, note: undefined },
  ].filter((row) => has(row.value));
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((row) => row.value as number), 1);
  const best = Math.max(...rows.map((row) => row.value as number));
  return (
    <div className="flex flex-col gap-1.5" aria-label="Sell price comparison">
      {rows.map((row) => {
        const win = rows.length > 1 && row.value === best;
        return (
          <div key={row.key} className="flex items-center gap-2" data-sell={row.key}>
            <span className="w-20 shrink-0 truncate text-ink-muted sm:w-24" title={row.label}>
              {row.label}
            </span>
            <span className="h-[5px] flex-1 overflow-hidden bg-line" aria-hidden>
              <span
                className={cn("block h-full", win ? "bg-emerald-400" : "bg-accent/70")}
                style={{ width: `${Math.max(4, ((row.value as number) / max) * 100)}%` }}
              />
            </span>
            <span className={cn("w-20 shrink-0 text-right font-semibold tabular-nums sm:w-24", win ? "text-emerald-300" : "text-ink-strong")}>
              {rub(row.value)}
            </span>
            {row.note && <span className="hidden w-28 shrink-0 truncate text-3xs text-ink-faint sm:inline">{row.note}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** One item: picture, quest-need verdict, flea vs trader, per-slot value and the 48h move. */
export function ItemCard({ visual, snapshot }: { visual: KnightVisualItem; snapshot?: string | null }) {
  const bestSell =
    has(visual.bestSellRUB) && visual.bestSellSource ? `${visual.bestSellSource} · ${rub(visual.bestSellRUB)}` : has(visual.bestSellRUB) ? rub(visual.bestSellRUB) : null;
  return (
    <VisualCard
      kind="item"
      leading={<Thumb src={visual.image} className="size-9 sm:size-12" fallback={<Package className="size-5 text-ink-faint" aria-hidden />} />}
      eyebrow={visual.shortName && visual.shortName !== visual.name ? `Item · ${visual.shortName}` : "Item"}
      title={
        <OutLink href={visual.url} className={nameLinkClass}>
          {visual.name}
        </OutLink>
      }
      subtitle={
        (visual.neededTotal && visual.neededTotal > 0) || visual.wikiQuests?.length || visual.progressKnown || visual.fleaStatus ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <KeepBadge neededTotal={visual.neededTotal} neededFir={visual.neededFir} progressKnown={visual.progressKnown} quests={visual.neededQuests} wikiQuests={visual.wikiQuests} />
            {visual.fleaStatus && <Pill>{visual.fleaStatus}</Pill>}
          </span>
        ) : undefined
      }
      actions={<SnapshotTag date={snapshot} />}
      footer={
        <>
          {visual.fleaForeign && (
            <span className="text-ink-muted" title="This mode's flea trades in another currency, so it isn't compared with trader roubles">
              Flea list <strong className="font-semibold tabular-nums text-ink-strong">{formatMoney(visual.fleaForeign.amount, visual.fleaForeign.currency)}</strong>
            </span>
          )}
          {has(visual.fleaPriceRUB) && (
            <span className="hidden text-ink-muted sm:inline">
              Flea list <strong className="font-semibold tabular-nums text-ink-strong">{rub(visual.fleaPriceRUB)}</strong>
            </span>
          )}
          {has(visual.perSlotRUB) && (
            <span className="text-ink-muted">
              Per slot <strong className="font-semibold tabular-nums text-ink-strong">{rub(visual.perSlotRUB)}</strong>
              {visual.slots && visual.slots > 1 ? <span className="text-ink-faint"> ({visual.slots} slots)</span> : null}
            </span>
          )}
          <ChangePill percent={visual.change48hPercent} />
          {visual.url && (
            <OutLink href={visual.url} className={cn(headerLinkClass, "ml-auto")} arrow={false}>
              Item page →
            </OutLink>
          )}
        </>
      }
    >
      <SellComparison visual={visual} />
      {bestSell && (
        <p className="text-ink-muted">
          {visual.fleaForeign ? "Best trader sell" : "Best sell"}: <strong className="font-semibold text-ink-title">{bestSell}</strong>
        </p>
      )}
      {visual.neededQuests && visual.neededQuests.length > 0 && (
        <p className="text-ink-muted">
          <span className={eyebrowClass}>For </span>
          {visual.neededQuests.slice(0, 4).join(" · ")}
          {visual.neededQuests.length > 4 ? ` +${visual.neededQuests.length - 4}` : ""}
        </p>
      )}
      {visual.wikiQuests && visual.wikiQuests.length > 0 && (
        <p className="text-ink-muted">
          <span className={eyebrowClass}>Mentioned in </span>
          {visual.wikiQuests.join(" · ")} (only on the wiki so far)
        </p>
      )}
    </VisualCard>
  );
}

function rowValue(row: KnightVisualItemListRow) {
  return has(row.lineSellRUB) ? row.lineSellRUB : has(row.lineBuyRUB) ? row.lineBuyRUB : null;
}

/** Several items: counts, unit and line prices, each line's share of the haul, and the total. */
export function ItemListCard({ visual, snapshot }: { visual: KnightVisualItemList; snapshot?: string | null }) {
  const values = visual.rows.map(rowValue);
  const max = Math.max(1, ...values.map((value) => value ?? 0));
  const selling = visual.rows.some((row) => has(row.lineSellRUB) || has(row.unitSellRUB));
  const count = visual.rows.reduce((sum, row) => sum + (row.count || 0), 0);
  return (
    <VisualCard
      kind="item_list"
      eyebrow={`${selling ? "Sell list" : "Shopping list"} · ${visual.rows.length} line${visual.rows.length === 1 ? "" : "s"}`}
      title={`${count} item${count === 1 ? "" : "s"}`}
      actions={<SnapshotTag date={snapshot} />}
      bodyClassName="gap-0 px-0 py-0"
      footer={
        <div className="flex w-full flex-wrap items-baseline justify-end gap-x-4 gap-y-1">
          {has(visual.totalSellRUB) && (
            <span className="flex items-baseline gap-2" data-total="sell">
              <span className={eyebrowClass}>Sell total</span>
              <strong className="text-sm font-bold tabular-nums text-emerald-300">{rub(visual.totalSellRUB)}</strong>
            </span>
          )}
          {has(visual.totalBuyRUB) && (
            <span className="flex items-baseline gap-2" data-total="buy">
              <span className={eyebrowClass}>Buy total</span>
              <strong className="text-sm font-bold tabular-nums text-accent-hi">{rub(visual.totalBuyRUB)}</strong>
            </span>
          )}
        </div>
      }
    >
      <ul className="flex flex-col divide-y divide-line/50">
        {visual.rows.map((row, index) => {
          const value = values[index];
          const unit = has(row.unitSellRUB) ? row.unitSellRUB : row.unitBuyRUB;
          return (
            <li key={`${row.name}-${index}`} className="relative flex items-center gap-2.5 px-3 py-1.5 transition-colors hover:bg-raised/50">
              <Thumb src={row.image} className="size-7" fallback={<Package className="size-3.5 text-ink-faint" aria-hidden />} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 font-semibold tabular-nums text-ink-mid">{row.count}×</span>
                  <OutLink href={row.url} className={cn(nameLinkClass, "truncate")} arrow={false}>
                    {row.shortName || row.name}
                  </OutLink>
                  {row.neededTotal ? (
                    <Pill tone="gold" title="Needed for open quests">
                      Keep{row.neededFir ? ` · ${row.neededFir} FIR` : ""}
                    </Pill>
                  ) : row.wikiQuests?.length ? (
                    <CheckQuestsPill quests={row.wikiQuests} />
                  ) : null}
                </span>
                {has(unit) && row.count > 1 && <span className="text-3xs tabular-nums text-ink-faint">{rub(unit)} each</span>}
              </span>
              <span className="w-24 shrink-0 text-right font-semibold tabular-nums text-ink-strong">{rub(value ?? unit)}</span>
              {has(value) && (
                <span className="absolute inset-x-0 bottom-0 h-px bg-transparent" aria-hidden>
                  <span className="block h-full bg-accent/50" style={{ width: `${(value / max) * 100}%` }} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </VisualCard>
  );
}
