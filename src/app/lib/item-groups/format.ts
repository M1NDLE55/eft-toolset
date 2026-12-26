import { Rubles } from "@/app/lib/currency";
import { escapeDiscordText } from "@/app/lib/text-safety";

export interface PriceListRow {
  name: string;
  price: number | null;
  vendor: string | null;
  /** A flea listing in another currency than roubles, shown beside the trader price, never added to it ("14 €"). */
  flea?: string | null;
}

export function formatGroupPriceList(name: string, rows: readonly PriceListRow[], total: number) {
  const lines = rows.map((row) => {
    const flea = row.flea ? ` · flea ${row.flea}` : "";
    return row.price !== null
      ? `• ${escapeDiscordText(row.name)} · ${Rubles.format(row.price)} (${escapeDiscordText(row.vendor ?? "")})${flea}`
      : `• ${escapeDiscordText(row.name)} · ${row.flea ? `flea ${row.flea}` : "no buyer"}`;
  });
  return [`**${escapeDiscordText(name)}**`, ...lines, total > 0 ? `Total: ${Rubles.format(total)}` : ""]
    .filter(Boolean)
    .join("\n");
}
