import type { StatDelta, StatKey } from "@/app/lib/builds/compare";
import { cn } from "@/lib/utils";
import { formatRub, formatRubCompact, formatWeight } from "./format";

const SHORT_LABELS: Record<StatKey, string> = {
  ergonomics: "Ergo",
  recoilVertical: "Recoil V",
  recoilHorizontal: "Recoil H",
  weight: "Weight",
  costRUB: "Cost",
  partCount: "Parts",
};

/** Full roubles from sm up; a short "265k ₽" on phones, where full figures overflow the cell. */
function Responsive({ phone, wide }: { phone: string; wide: string }) {
  return (
    <>
      <span className="sm:hidden" title={wide}>
        {phone}
      </span>
      <span className="max-sm:hidden">{wide}</span>
    </>
  );
}

function formatValue(key: StatKey, value: number | null) {
  if (value === null) return "-";
  if (key === "costRUB") return <Responsive phone={formatRubCompact(value)} wide={formatRub(value)} />;
  if (key === "weight") return formatWeight(value);
  return String(Math.round(value));
}

function formatDelta(key: StatKey, value: number | null) {
  if (value === null || value === 0) return "±0";
  const sign = value > 0 ? "+" : "−";
  const magnitude = Math.abs(value);
  if (key === "costRUB") return <Responsive phone={`${sign}${formatRubCompact(magnitude)}`} wide={`${sign}${formatRub(magnitude)}`} />;
  if (key === "weight") return `${sign}${magnitude.toFixed(2)}`;
  return `${sign}${Math.round(magnitude)}`;
}

export function StatDeltaTable({
  rows,
  leftLabel,
  rightLabel,
  leftShort,
  rightShort,
  loading = false,
}: {
  rows: StatDelta[];
  leftLabel: string;
  rightLabel: string;
  /** Column headings on phones, where the full labels would truncate (e.g. "A" and "B"). */
  leftShort?: string;
  rightShort?: string;
  loading?: boolean;
}) {
  const heading = (label: string, short: string | undefined) =>
    short ? (
      <>
        <span className="sm:hidden">{short}</span>
        <span className="max-sm:hidden">{label}</span>
      </>
    ) : (
      label
    );
  return (
    <table className="w-full table-fixed border-collapse border border-line bg-panel text-sm">
      <thead>
        <tr className="text-3xs font-bold uppercase tracking-widest text-ink-muted">
          <th scope="col" className="w-[25%] px-2 py-2 text-left font-bold sm:w-[28%] sm:px-3">Stat</th>
          <th scope="col" className="truncate px-2 py-2 text-right font-bold tracking-wider sm:tracking-widest" title={leftLabel}>{heading(leftLabel, leftShort)}</th>
          <th scope="col" className="truncate px-2 py-2 text-right font-bold tracking-wider sm:tracking-widest" title={rightLabel}>{heading(rightLabel, rightShort)}</th>
          <th scope="col" className="w-[26%] px-2 py-2 text-right font-bold sm:w-[22%] sm:px-3">Δ</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-t border-raised-2">
            <th scope="row" className="truncate px-2 py-2 text-left text-2xs font-bold uppercase tracking-wide text-ink-soft sm:px-3 sm:tracking-widest">
              <span className="sm:hidden">{SHORT_LABELS[row.key]}</span>
              <span className="max-sm:hidden">{row.label}</span>
            </th>
            {[row.left, row.right].map((value, index) => (
              <td key={index} className="truncate px-2 py-2 text-right text-xs font-black tabular-nums text-ink-title sm:text-sm">
                {loading ? <span className="ml-auto block h-4 w-12 animate-shimmer" /> : formatValue(row.key, value)}
              </td>
            ))}
            <td
              className={cn(
                "whitespace-nowrap px-2 py-2 text-right text-xs font-bold tabular-nums sm:px-3",
                row.verdict === "better" ? "text-emerald-300" : row.verdict === "worse" ? "text-red-300" : "text-ink-low"
              )}
            >
              {loading ? null : formatDelta(row.key, row.delta)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
