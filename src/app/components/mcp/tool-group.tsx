"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import Link from "@/app/lib/navigation/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const WIDE = "(min-width: 640px)";

function subscribe(listener: () => void) {
  const media = window.matchMedia?.(WIDE);
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}

/** From sm up (and on the server, so the page is whole without JavaScript), every group is open. */
function useWide() {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(WIDE).matches ?? true, () => true);
}

/**
 * One tool's MCP tools. On a phone it folds into a disclosure, so the reference isn't screens long;
 * from sm it's always open and its title is a plain heading.
 */
export function McpToolGroup({ tool, href, count, children }: { tool: string; href: string; count: number; children: ReactNode }) {
  const wide = useWide();
  return (
    <details open={wide || undefined} className="group/tools">
      <summary
        onClick={(event) => {
          // Wide, it stays open; the tool's link inside still works.
          if (wide && !(event.target as Element).closest("a")) event.preventDefault();
        }}
        className={cn(
          "flex list-none items-center gap-2 [&::-webkit-details-marker]:hidden",
          wide ? "cursor-default" : "min-h-11 cursor-pointer border border-line bg-panel px-3"
        )}
      >
        {!wide && <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-accent transition-transform group-open/tools:rotate-90" />}
        <h3 className="min-w-0 flex-1 text-sm font-bold text-ink-strong">
          {wide ? (
            <Link href={href} className="hover:text-ink-title hover:underline">
              {tool}
            </Link>
          ) : (
            tool
          )}
        </h3>
        {!wide && <span className="shrink-0 text-3xs uppercase tracking-widest text-ink-low">{count} tools</span>}
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}
