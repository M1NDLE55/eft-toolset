import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { formatMoney, Rubles } from "@/app/lib/currency";
import type { CachedVendorPrice, ComposedItem } from "@/app/lib/cache/types";
import { CURRENCY_NAME, FLEA_MARKET, bestBuy, bestSell, fleaBuyBasis, fleaCurrency, offerPriceText, sellSourceLabel } from "@/app/lib/item-price";
import type { ItemNeeds } from "@/app/lib/item-needs";
import type { MarketHistoryState } from "@/app/lib/prices/use-market-history";
import type { ItemWiki } from "@/app/lib/wiki/item-wiki";
import { WikiCredit, WikiSections } from "@/app/components/wiki/wiki-text";
import type { ItemCardId } from "@/app/lib/item-views/views";
import { cn } from "@/lib/utils";
import { BartersUsing, CraftsUsing, HideoutUses, UsedInTasks, WaysToGet } from "./item-relations";
import { MarketHistoryChart, type LiveMarketPrice } from "./price-trend";
import { WikiQuestNote } from "./wiki-quest-note";
import { marketPointsIn, marketSeries } from "@/app/lib/prices/market-history";

export interface CardContext {
  item: ComposedItem;
  wiki: ItemWiki | null;
  needs: ItemNeeds | null;
  /** The item's market history (the same for everyone), and the page's live prices to end the line at. */
  market: MarketHistoryState;
  live: LiveMarketPrice | null;
  now: number;
}

export interface CardDefinition {
  render: (context: CardContext) => ReactNode;
  /** True when the card has nothing for this item; empty cards are hidden outside editing. */
  empty?: (context: CardContext) => boolean;
  /** Shown in place of an empty card while editing. */
  emptyText?: string;
  count?: (context: CardContext) => number;
  /** A single figure: drawn compactly, and two to a row on phones. */
  stat?: boolean;
}

function StatValue({ value, hint, tone }: { value: string; hint?: string; tone?: "good" | "bad" }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span
        className={cn(
          "truncate text-lg font-semibold tabular-nums",
          tone === "good" ? "text-emerald-400" : tone === "bad" ? "text-red-400" : "text-ink-title"
        )}
      >
        {value}
      </span>
      {hint && <span className="truncate text-xs text-ink-muted">{hint}</span>}
    </div>
  );
}

function PriceList({
  offers,
  best,
  fleaNote,
}: {
  /**
   * A flea offer may carry its price in another currency (offerPriceText), with priceRUB its cost at
   * the mode's trader rate; a priceRUB of 0 means no rouble figure (a sale, which has no rate).
   */
  offers: CachedVendorPrice[];
  best: CachedVendorPrice | undefined;
  fleaNote?: string;
}) {
  return (
    <ul className="-mx-3 -my-1">
      {offers.map((offer, index) => (
        <li
          // A trader can sell an item at several levels, or as a preset.
          key={`${offer.vendor.name}-${index}`}
          className={cn(
            "flex items-center justify-between gap-3 px-3 py-1.5 text-sm",
            offer === best ? "text-ink-title" : "text-ink-soft"
          )}
        >
          <span className="min-w-0">
            <span className="block truncate">
              {offer.vendor.name}
              {offer.minTraderLevel && <span className="ml-1.5 text-xs text-ink-low">LL{offer.minTraderLevel}</span>}
              {fleaNote && offer.vendor.name === FLEA_MARKET && <span className="ml-2 text-xs text-ink-low">{fleaNote}</span>}
              {offer === best && <span className="ml-2 text-3xs uppercase tracking-widest text-accent">Best</span>}
            </span>
            {offer.preset && (
              <span className="block truncate text-xs text-ink-low" title={offer.preset}>
                As the default preset
              </span>
            )}
            {offer.taskUnlock && (
              <span className="flex items-center gap-1 truncate text-xs text-amber-300/80">
                <Lock aria-hidden className="h-3 w-3 shrink-0" />
                After {offer.taskUnlock.name}
              </span>
            )}
          </span>
          <span className="shrink-0 text-right tabular-nums">
            {offerPriceText(offer)}
            {offer.currency && offer.priceRUB > 0 && <span className="block text-xs text-ink-low">≈ {Rubles.format(offer.priceRUB)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Facts({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="min-w-0 text-right tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

const sellOffers = (item: ComposedItem) => [...item.sellFor].sort((a, b) => b.priceRUB - a.priceRUB);
const buyOffers = (item: ComposedItem) => [...item.buyFor].sort((a, b) => a.priceRUB - b.priceRUB);
const recipeCount = (item: ComposedItem) => (item.bartersGiving?.length ?? 0) + (item.craftsGiving?.length ?? 0);

function NeedsBody({ needs }: { needs: ItemNeeds | null }) {
  if (!needs) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-lg font-semibold text-emerald-400">Safe to sell</p>
        <p className="text-xs text-ink-muted">No task or hideout upgrade needs it.</p>
      </div>
    );
  }
  const rows: [string, string][] = [];
  if (needs.forTasks > 0) rows.push(["Tasks", `${needs.forTasks} for ${plural(needs.taskCount, "task")}`]);
  if (needs.forHideout > 0) rows.push(["Hideout", `${needs.forHideout} for ${plural(needs.upgradeCount, "upgrade")}`]);
  if (needs.hideoutSlots > 0) rows.push(["Installed", `Up to ${needs.hideoutSlots} in the hideout`]);
  if (needs.otherTaskCount > 0) rows.push(["Also", `${plural(needs.otherTaskCount, "task")} use it or take other items`]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-lg font-semibold text-ink-title">
          {needs.total > 0 ? `Keep ${needs.total}` : needs.hideoutSlots > 0 ? "Keep for the hideout" : needs.otherTaskCount > 0 ? "Check its tasks" : "Check its quests"}
        </p>
        {needs.foundInRaid > 0 && (
          <span className="border border-accent-line bg-accent-wash px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-accent-hi">
            {needs.foundInRaid} found in raid
          </span>
        )}
      </div>
      {rows.length > 0 && <Facts rows={rows} />}
      <WikiQuestNote quests={needs.wikiQuests} />
    </div>
  );
}

export const CARD_DEFINITIONS: Record<ItemCardId, CardDefinition> = {
  "best-sell": {
    stat: true,
    render: ({ item }) => {
      const best = bestSell(item);
      // A flea in another currency isn't weighed against traders: the best trader, with the flea beside it.
      const flea = item.foreignFlea;
      if (flea) {
        const listing = flea.lowestListing !== null ? `flea ${formatMoney(flea.lowestListing, flea.currency)}` : null;
        return (
          <StatValue
            value={best ? Rubles.format(best.price) : listing ? formatMoney(flea.lowestListing!, flea.currency) : "-"}
            hint={best ? [`Best trader: ${best.vendor}`, listing].filter(Boolean).join(" · ") : listing ? "Lowest flea listing" : "Cannot be sold"}
          />
        );
      }
      return (
        <StatValue
          value={best ? Rubles.format(best.price) : "-"}
          hint={best ? sellSourceLabel(best) : "Cannot be sold"}
        />
      );
    },
  },
  "per-slot": {
    stat: true,
    render: ({ item }) => {
      const best = bestSell(item);
      const slots = item.width * item.height;
      return (
        <StatValue
          value={best && !item.weapon ? Rubles.format(best.price / slots) : "-"}
          hint={item.weapon ? "Depends on attachments" : `${plural(slots, "slot")}${item.foreignFlea && best ? ", trader price" : ""}`}
        />
      );
    },
  },
  "flea-fee": {
    stat: true,
    render: ({ item }) => {
      const flea = item.sellFor.find((offer) => offer.vendor.name === FLEA_MARKET);
      return (
        <StatValue
          value={item.fleaMarketFee !== null ? Rubles.format(item.fleaMarketFee) : "-"}
          hint={
            item.fleaBanned
              ? "Banned from flea"
              : item.foreignFlea
                ? `Not known for listings in ${item.foreignFlea.currency}`
                : item.fleaMarketFee !== null
                ? flea
                  ? `Lists at ${Rubles.format(flea.priceRUB)}`
                  : undefined
                : "Not on flea"
          }
        />
      );
    },
  },
  "change-48h": {
    stat: true,
    render: ({ item }) => {
      const change = item.changeLast48hPercent;
      return (
        <StatValue
          value={change !== null ? `${change > 0 ? "+" : ""}${change.toFixed(1)}%` : "-"}
          tone={change === null || change === 0 ? undefined : change > 0 ? "good" : "bad"}
          hint="Flea average"
        />
      );
    },
  },
  "sell-to": {
    empty: ({ item }) => item.sellFor.length === 0 && item.foreignFlea?.lowestListing == null,
    render: ({ item }) => {
      const best = bestSell(item);
      const flea = item.foreignFlea;
      if (flea) {
        // Trader roubles and flea euros side by side, with no "Best" between them.
        return (
          <div className="flex flex-col gap-2">
            {sellOffers(item).length > 0 && <PriceList offers={sellOffers(item)} best={undefined} />}
            {flea.lowestListing !== null && (
              <PriceList offers={[{ vendor: { name: FLEA_MARKET }, priceRUB: 0, price: flea.lowestListing, currency: flea.currency }]} best={undefined} fleaNote="lowest listing" />
            )}
            <p className="text-xs text-ink-muted">Flea prices are in {CURRENCY_NAME[flea.currency]} and aren&apos;t compared with trader prices.</p>
          </div>
        );
      }
      return (
        <PriceList
          offers={sellOffers(item)}
          best={item.sellFor.find((offer) => offer.vendor.name === best?.vendor)}
          fleaNote="lowest listing"
        />
      );
    },
  },
  "buy-from": {
    empty: ({ item }) => item.buyFor.length === 0,
    render: ({ item }) => {
      const list = <PriceList offers={buyOffers(item)} best={bestBuy(item) ?? undefined} fleaNote={fleaBuyBasis(item)} />;
      const flea = item.foreignFlea;
      if (!flea) return list;
      return (
        <div className="flex flex-col gap-2">
          {list}
          <p className="text-xs text-ink-muted">
            {flea.rubPerUnit !== null
              ? `The flea price in roubles uses what this mode's traders sell ${flea.currency === "EUR" ? "a euro" : "a dollar"} for (${Rubles.format(flea.rubPerUnit)}).`
              : `No trader here sells ${flea.currency === "EUR" ? "euros" : "dollars"}, so the flea price isn't compared with trader prices.`}
          </p>
        </div>
      );
    },
  },
  "price-history": {
    emptyText: "Appears once this item's prices have been recorded for a few hours.",
    // Shown from the second recording on: the first alone is only today's price.
    empty: ({ item, market }) =>
      !market.loading && (market.points === null || marketSeries(marketPointsIn(market.points, fleaCurrency(item))).points.length < 2),
    render: ({ item, market, live, now }) =>
      market.points ? (
        <MarketHistoryChart points={market.points} currency={fleaCurrency(item)} live={live} now={now} />
      ) : (
        <div className="h-24 animate-pulse bg-raised" aria-label="Loading price history" />
      ),
  },
  "flea-market": {
    empty: ({ item }) => !item.info && item.fleaMarketFee === null && !item.fleaBanned,
    render: ({ item }) => {
      const info = item.info;
      const rows: [string, ReactNode][] = [];
      // The flea figures are in the mode's flea currency; the base price is the handbook's roubles.
      const flea = (amount: number) => formatMoney(amount, fleaCurrency(item));
      if (item.fleaBanned) rows.push(["Flea market", "Banned"]);
      if (info?.lastLowPrice != null && !item.fleaBanned) rows.push(["Lowest listing", flea(info.lastLowPrice)]);
      if (info?.avg24hPrice) rows.push(["24h average", flea(info.avg24hPrice)]);
      if (info?.low24hPrice && info.high24hPrice) {
        rows.push(["24h range", `${flea(info.low24hPrice)} – ${flea(info.high24hPrice)}`]);
      } else if (item.foreignFlea && info?.high24hPrice) {
        rows.push(["24h high", flea(info.high24hPrice)]);
      }
      if (info?.lastOfferCount != null && !item.fleaBanned) rows.push(["Listings", info.lastOfferCount.toLocaleString("en-US")]);
      if (item.fleaMinLevel) rows.push(["Flea level", `Level ${item.fleaMinLevel}`]);
      if (info?.basePrice) rows.push(["Base price", Rubles.format(info.basePrice)]);
      return rows.length > 0 ? <Facts rows={rows} /> : <p className="text-sm text-ink-muted">No flea market data.</p>;
    },
  },
  needs: {
    render: ({ needs }) => <NeedsBody needs={needs} />,
  },
  about: {
    render: ({ item }) => {
      const info = item.info;
      const rows: [string, ReactNode][] = [];
      if (info?.categories.length) rows.push(["Category", info.categories.slice(0, 2).join(" · ")]);
      if (info?.weight != null) rows.push(["Weight", `${info.weight.toLocaleString("en-US", { maximumFractionDigits: 3 })} kg`]);
      rows.push(["Size", `${item.width}×${item.height}${item.weapon ? " stripped" : ""}`]);
      if (info?.stackMaxSize && info.stackMaxSize > 1) rows.push(["Stacks to", info.stackMaxSize.toLocaleString("en-US")]);
      return (
        <div className="flex flex-col gap-3">
          {info?.description && <p className="text-sm leading-relaxed text-ink-body">{info.description}</p>}
          <Facts rows={rows} />
        </div>
      );
    },
  },
  tasks: {
    emptyText: "No task needs this item.",
    empty: ({ item }) => item.usedInTasks.length === 0 && !item.wikiQuests?.length,
    count: ({ item }) => item.usedInTasks.length + (item.wikiQuests?.length ?? 0),
    render: ({ item }) => (
      <div className="flex flex-col gap-3">
        {item.usedInTasks.length > 0 && <UsedInTasks tasks={item.usedInTasks} />}
        <WikiQuestNote quests={item.wikiQuests} />
      </div>
    ),
  },
  hideout: {
    emptyText: "No hideout upgrade needs this item.",
    empty: ({ item }) => item.hideoutRequirements.length + item.hideoutSlots.length === 0,
    count: ({ item }) => item.hideoutRequirements.length + item.hideoutSlots.length,
    render: ({ item }) => <HideoutUses requirements={item.hideoutRequirements} slots={item.hideoutSlots} />,
  },
  "barters-using": {
    emptyText: "No barter takes this item.",
    empty: ({ item }) => item.bartersUsing.length === 0,
    count: ({ item }) => item.bartersUsing.length,
    render: ({ item }) => <BartersUsing barters={item.bartersUsing} />,
  },
  "crafts-using": {
    emptyText: "No craft takes this item.",
    empty: ({ item }) => item.craftsUsing.length === 0,
    count: ({ item }) => item.craftsUsing.length,
    render: ({ item }) => <CraftsUsing crafts={item.craftsUsing} />,
  },
  obtain: {
    emptyText: "No barter or craft gives this item.",
    empty: ({ item }) => recipeCount(item) === 0,
    count: ({ item }) => recipeCount(item),
    render: ({ item }) => <WaysToGet barters={item.bartersGiving ?? []} crafts={item.craftsGiving ?? []} />,
  },
  "wiki-where": {
    emptyText: "The wiki doesn't say where to find this item.",
    empty: ({ wiki }) => !wiki || wiki.whereToFind.length === 0,
    render: ({ wiki }) =>
      wiki && (
        <>
          <WikiSections sections={wiki.whereToFind} />
          <WikiCredit wiki={wiki} />
        </>
      ),
  },
  "wiki-notes": {
    emptyText: "No wiki notes for this item.",
    empty: ({ wiki }) => !wiki || (wiki.notes.length === 0 && wiki.facts.length === 0),
    render: ({ wiki }) =>
      wiki && (
        <>
          <div className="flex flex-col gap-3">
            {wiki.facts.length > 0 && <Facts rows={wiki.facts.map((fact) => [fact.label, fact.value])} />}
            <WikiSections sections={wiki.notes} />
          </div>
          <WikiCredit wiki={wiki} />
        </>
      ),
  },
};
