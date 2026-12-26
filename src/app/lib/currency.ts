export const Rubles = Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  currencyDisplay: "symbol",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const MONEY: Record<"RUB" | "EUR" | "USD", Intl.NumberFormat> = {
  RUB: Rubles,
  EUR: new Intl.NumberFormat("ru-RU", { style: "currency", currency: "EUR", currencyDisplay: "symbol", minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  USD: new Intl.NumberFormat("ru-RU", { style: "currency", currency: "USD", currencyDisplay: "symbol", minimumFractionDigits: 0, maximumFractionDigits: 0 }),
};

/** An amount in roubles, euros or dollars, as Rubles formats roubles: "14 €". */
export function formatMoney(amount: number, currency: "RUB" | "EUR" | "USD" = "RUB") {
  return MONEY[currency].format(amount);
}
