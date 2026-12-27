/** "1,234,567 ₽": plain grouping that reads well in search results, unlike the UI's ru-RU format. */
export function formatRoubles(value: number) {
  return `${Math.round(value).toLocaleString("en-US")} ₽`;
}

const SYMBOL = { RUB: "₽", EUR: "€", USD: "$" } as const;

/** Like formatRoubles, in the currency given: a flea price where the flea doesn't trade in roubles. */
export function formatAmount(value: number, currency: keyof typeof SYMBOL) {
  return `${Math.round(value).toLocaleString("en-US")} ${SYMBOL[currency]}`;
}

export function plural(count: number, word: string, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}
