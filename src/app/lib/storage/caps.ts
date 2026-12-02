/**
 * The message when a library is at its cap, or null while there's room. Calm on purpose: nothing
 * already saved is lost, even past the cap (a browser that saved more before the caps matched the
 * account's keeps it all); only adding another waits for room.
 */
export function capMessage(noun: string, count: number, limit: number): string | null {
  if (count < limit) return null;
  if (count === limit) return `You have ${limit} ${noun}, the most there's room for. Delete one to add another.`;
  const over = count - limit + 1;
  return `You have ${count} ${noun}. They're all kept, and there's room for ${limit}: delete ${over} to add another.`;
}
