import { Fragment } from "react";
import Link from "@/app/lib/navigation/link";
import type { ItemWikiQuest } from "@/app/lib/cache/types";

/** The quests only the wiki has so far that name an item, linked. It gives no amounts: no total counts them. */
export function WikiQuestNote({ quests }: { quests: ItemWikiQuest[] | undefined }) {
  if (!quests?.length) return null;
  const one = quests.length === 1;
  return (
    <p className="text-sm text-ink-body">
      Mentioned in{" "}
      {quests.map((quest, index) => (
        <Fragment key={quest.slug}>
          {index > 0 && (index === quests.length - 1 ? " and " : ", ")}
          <Link href={`/quests/${quest.slug}`} className="text-accent-hi underline-offset-2 hover:underline">
            {quest.name}
          </Link>
          {quest.trader && ` (${quest.trader})`}
        </Fragment>
      ))}
      .{" "}
      <span className="text-xs text-ink-muted">
        Only the wiki has {one ? "this quest" : "these quests"} so far, so {one ? "it isn\u2019t" : "they aren\u2019t"} in any count here: read {one ? "it" : "them"} before you sell.
      </span>
    </p>
  );
}
