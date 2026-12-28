import type { WikiPageRecord } from "./snapshot";

/** What to say of any quest the wiki files as a community goal, before its amounts can be read as one player's. */
export const COMMUNITY_GOAL_NOTE =
  "This is a community goal: all players work towards one shared target. Large amounts on its wiki page are that shared target, not what one player needs.";

/** An amount this big for one item is everyone's; a goal's page can also list small ones that are the player's own. */
const SHARED_FROM = 1_000;

export function isCommunityGoal(page: Pick<WikiPageRecord, "categories">) {
  return (page.categories ?? []).some((category) => /^community goal quests$/i.test(category.trim()));
}

/** A community goal's text with the shared targets in its item tables ("Item name | Amount | …") marked as everyone's. */
export function markSharedAmounts(text: string) {
  let column = -1;
  return text
    .split("\n")
    .map((line) => {
      if (!line.startsWith("|")) {
        column = -1;
        return line;
      }
      const cells = line.split("|");
      const header = cells.findIndex((cell) => /^amount$/i.test(cell.trim()));
      if (header >= 0) {
        column = header;
        return line;
      }
      const amount = cells[column]?.trim() ?? "";
      if (!/^\d[\d\s.,]*$/.test(amount) || Number(amount.replace(/\D/g, "")) < SHARED_FROM) return line;
      cells[column] = ` ${amount} from all players together `;
      return cells.join("|");
    })
    .join("\n");
}
