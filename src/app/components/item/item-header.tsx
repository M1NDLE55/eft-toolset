import Image from "@/app/lib/navigation/image";
import { ExternalLink } from "lucide-react";
import Share from "./share";
import type { ComposedItem } from "@/app/lib/cache/types";
import { PAGE_TITLE } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";

/** The item's name, picture, and size: always shown, whatever the view. */
export function ItemHeader({ item }: { item: ComposedItem }) {
  const buildSize =
    item.weapon?.defaultWidth && item.weapon.defaultHeight
      ? `${item.weapon.defaultWidth}×${item.weapon.defaultHeight}`
      : null;
  const knightPrompt = `Price check ${item.name} — keep or sell?`;
  return (
    // On phones the picture, Knight and Share share the top row and the name gets the panel's full
    // width below, so a long name wraps instead of running under them; from sm all sit in one row.
    <div className="relative flex flex-col gap-3 border border-line bg-panel p-3 sm:flex-row sm:items-center">
      {item.gridImageLink && (
        <div className="flex h-14 w-14 shrink-0 items-center justify-center bg-raised sm:h-16 sm:w-16">
          <Image
            src={item.gridImageLink}
            alt=""
            width={64 * item.width}
            height={64 * item.height}
            priority
            className="h-auto max-h-14 w-auto max-w-14 object-contain sm:max-h-16 sm:max-w-16"
          />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h1 className={cn(PAGE_TITLE, "text-xl break-words sm:text-2xl")}>{item.name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-mid">
          {item.shortName && item.shortName !== item.name && (
            <span className="border border-line-2 px-1.5 py-0.5 uppercase tracking-wider">{item.shortName}</span>
          )}
          <span className="border border-line-2 px-1.5 py-0.5 tabular-nums">
            {item.width}×{item.height}
            {item.weapon && " stripped"}
          </span>
          {buildSize && <span className="border border-line-2 px-1.5 py-0.5 tabular-nums">{buildSize} default build</span>}
          {item.wikiLink && (
            <a
              href={item.wikiLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-accent-gold underline-offset-2 hover:underline max-sm:-my-2.5 max-sm:min-h-10 max-sm:px-1.5"
            >
              Wiki <ExternalLink aria-hidden className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
      {/* With no picture the name is the top row, so the buttons drop below it on a phone instead. */}
      <div className={cn("flex items-center gap-2 sm:shrink-0 sm:self-start", item.gridImageLink && "max-sm:absolute max-sm:top-3 max-sm:right-3")}>
        {/* A phone keeps the label short so it fits beside the picture and Share. */}
        <AskKnightLink prompt={knightPrompt} send label="Keep or sell?" className="sm:hidden" />
        <AskKnightLink prompt={knightPrompt} send label="Ask Knight: keep or sell?" className="max-sm:hidden" />
        <Share title={item.name} />
      </div>
    </div>
  );
}
