import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { MODE_LABEL, type GameMode } from "@/components/game-mode/mode";
import { cn } from "@/lib/utils";

/*
 * Small pieces the guide and reference pages (ammo, keys, gunsmith, best builds, map quests, price
 * tables) share: the filter toolbar's search box, pills and empty state, sortable table headers, and
 * item names and thumbnails. Client-safe: nothing here imports server-only code.
 */

/** "Loading PvE prices…" while the page re-renders for the visitor's new mode, else "Live PvP prices". */
export function liveModeNote(
  switching: boolean,
  current: GameMode,
  rendered: GameMode,
  { noun = "prices", live = true }: { noun?: string; live?: boolean } = {}
) {
  return switching ? `Loading ${MODE_LABEL[current]} ${noun}…` : `${live ? "Live " : ""}${MODE_LABEL[rendered]} ${noun}`;
}

const SEARCH_SIZES = {
  // Keep the phone input at 16px to avoid Safari zoom, with a full-height clear target.
  touch: {
    icon: "left-3 h-4 w-4",
    input: "h-10 pl-9 pr-11 text-base sm:pr-8 sm:text-sm max-sm:[&::-webkit-search-cancel-button]:appearance-none",
    clear: "right-0 flex size-10 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:right-2 sm:size-auto sm:p-1",
    x: "h-4 w-4 sm:h-3.5 sm:w-3.5",
  },
  md: { icon: "left-3 h-4 w-4", input: "h-10 pl-9 pr-8 text-sm", clear: "right-2 p-1", x: "h-3.5 w-3.5" },
  sm: { icon: "left-2.5 h-3.5 w-3.5", input: "h-8 pl-8 pr-7 text-xs", clear: "right-1.5 p-0.5", x: "h-3 w-3" },
};

/** A search box with a leading search icon and a clear button once something is typed. */
export function FilterSearchInput({
  value,
  onChange,
  label,
  placeholder,
  clearLabel = "Clear search",
  size = "md",
  className = "block",
  inputClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Screen-reader label. */
  label: string;
  placeholder: string;
  clearLabel?: string;
  size?: keyof typeof SEARCH_SIZES;
  /** Classes for the wrapping label: width and flex behaviour. */
  className?: string;
  inputClassName?: string;
}) {
  const sizes = SEARCH_SIZES[size];
  return (
    <label className={cn("relative", className)}>
      <span className="sr-only">{label}</span>
      <Search aria-hidden className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-dim", sizes.icon)} />
      <input
        type="search"
        enterKeyHint="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={cn(
          "w-full border border-line-2 bg-base text-ink-strong placeholder:text-ink-dim focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
          sizes.input,
          inputClassName
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={clearLabel}
          className={cn("absolute top-1/2 -translate-y-1/2 text-ink-dim hover:text-ink", sizes.clear)}
        >
          <X className={sizes.x} aria-hidden />
        </button>
      )}
    </label>
  );
}

/** An on/off filter toggle in a guide's filter toolbar. */
export function FilterPill({
  active,
  onClick,
  title,
  className,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      onClick={onClick}
      className={cn(
        "h-8 shrink-0 border px-2.5 text-3xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
        active ? "border-accent bg-accent-wash text-ink-title" : "border-line-2 text-ink-muted hover:text-ink",
        className
      )}
    >
      {children}
    </button>
  );
}

/** The toolbar's "Reset" link-button, shown while any filter is on. */
export function FilterResetButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-8 px-2 text-3xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline",
        className
      )}
    >
      Reset
    </button>
  );
}

/** What a filtered list shows when nothing matches, with a button to clear the filters. */
export function FilterEmptyState({ message, hint, onClear }: { message: ReactNode; hint?: ReactNode; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 border border-dashed border-line-2 p-8 text-center">
      <p className="text-sm font-semibold text-ink">{message}</p>
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      <button
        type="button"
        onClick={onClear}
        className="mt-1 border border-accent-line bg-accent-wash px-3 py-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi hover:border-accent"
      >
        Clear filters
      </button>
    </div>
  );
}

export interface SortState<K extends string> {
  key: K;
  descending: boolean;
}

/** Clicking the sorted column flips it; clicking another sorts by it in its natural direction. */
export function nextSort<K extends string>(sort: SortState<K>, key: K, defaultDescending: Record<K, boolean>): SortState<K> {
  return sort.key === key ? { key, descending: !sort.descending } : { key, descending: defaultDescending[key] };
}

function SortArrow({ descending, className }: { descending: boolean; className: string }) {
  return descending ? <ArrowDown className={className} aria-hidden /> : <ArrowUp className={className} aria-hidden />;
}

/** A sortable table column header. */
export function SortHeader<K extends string>({
  label,
  title,
  column,
  sort,
  align = "right",
  className,
  onSort,
}: {
  label: string;
  title?: string;
  column: K;
  sort: SortState<K>;
  align?: "left" | "right";
  className?: string;
  onSort: (key: K) => void;
}) {
  const active = sort.key === column;
  const arrow = active && <SortArrow descending={sort.descending} className="h-3 w-3" />;
  return (
    <th scope="col" title={title} className={cn("px-2 py-2 font-bold whitespace-nowrap", align === "left" ? "text-left" : "text-right", className)}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "inline-flex min-h-6 items-center gap-0.5 uppercase tracking-widest transition-colors hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent",
          active ? "text-accent-hi" : "text-ink-muted"
        )}
      >
        {align === "right" && arrow}
        {label}
        {align === "left" && arrow}
      </button>
    </th>
  );
}

/** The sort strip above a table's stacked mobile cards. */
export function MobileSortBar<K extends string>({
  options,
  label,
  size = "sm",
  sort,
  onSort,
}: {
  label: string;
  size?: "sm" | "touch";
  options: { key: K; label: string }[];
  sort: SortState<K>;
  onSort: (key: K) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line bg-raised px-3 py-1.5">
      <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Sort</span>
      <div role="group" aria-label={label} className="flex items-center gap-1">
        {options.map((option) => {
          const active = sort.key === option.key;
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={active}
              onClick={() => onSort(option.key)}
              className={cn(
                "inline-flex items-center gap-0.5 border font-bold uppercase tracking-wider",
                size === "touch" ? "min-h-10 px-2.5 text-2xs" : "h-7 px-2 text-3xs",
                active ? "border-accent bg-accent-wash text-accent-hi" : "border-line-2 text-ink-muted"
              )}
            >
              {option.label}
              {active && <SortArrow descending={sort.descending} className={size === "touch" ? "size-3" : "size-2.5"} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const NAME_LINK = "underline-offset-2 hover:text-ink-title hover:underline";

/** An item's name: a link to its rundown when it has a page, plain text otherwise. */
export function ItemNameLink({
  name,
  slug,
  className,
  linkClassName = NAME_LINK,
  children,
}: {
  name: string;
  slug: string | null | undefined;
  /** Classes for both the link and the plain text. */
  className: string;
  /** Classes added only to the link. */
  linkClassName?: string;
  children?: ReactNode;
}) {
  const label = children ?? name;
  if (!slug) return <span className={className}>{label}</span>;
  return (
    <ItemRundownLink item={{ name, normalizedName: slug }} className={`${className} ${linkClassName}`}>
      {label}
    </ItemRundownLink>
  );
}

/** A bordered thumbnail box for an item's grid image; `children` shows when there is no image. */
export function ItemIconTile({
  src,
  width = 32,
  height = 32,
  className = "size-8",
  imageClassName = "max-h-7.5",
  children,
}: {
  src: string | null | undefined;
  width?: number;
  height?: number;
  /** The box's size. */
  className?: string;
  imageClassName?: string;
  children?: ReactNode;
}) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center border border-line bg-well", className)}>
      {src ? (
        <Image src={src} alt="" width={width} height={height} className={cn("w-auto object-contain", imageClassName)} />
      ) : (
        children
      )}
    </span>
  );
}
