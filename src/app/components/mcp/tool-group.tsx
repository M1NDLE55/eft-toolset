import { ChevronRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { BUILD_TOOLS, READ_TOOLS } from "@/app/lib/mcp/action-policy";
import type { MCP_TOOL_GROUPS } from "@/app/lib/mcp/catalog";

const reads = new Set<string>(READ_TOOLS);

function permission(name: string) {
  if (reads.has(name)) return "Read";
  if (BUILD_TOOLS.some((tool) => tool === name)) return "Can write with saveTo";
  if (name === "create_raid_plan") return "Can write with save";
  return "Can write";
}

export function McpToolGroup({ group }: { group: (typeof MCP_TOOL_GROUPS)[number] }) {
  return (
    <details className="group/tools">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-3 hover:bg-raised [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 text-accent group-open/tools:rotate-90" />
        <h3 className="flex-1 text-sm font-bold text-ink-strong">{group.tool}</h3>
        <span className="text-xs tabular-nums text-ink-muted">{group.tools.length}</span>
      </summary>
      <ul className="divide-y divide-line border-t border-line bg-well">
        {group.tools.map(({ name, summary }) => (
          <li key={name} className="grid gap-1 px-3 py-3 text-sm text-ink-body">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="text-xs text-accent-hi">{name}</code>
              <span className="text-xs text-ink-soft">{permission(name)}</span>
            </div>
            {summary}
          </li>
        ))}
      </ul>
      {group.href !== "/mcp" && (
        <Link href={group.href} className="block px-3 py-2 text-xs text-accent-hi hover:underline">
          Open {group.tool} ↗
        </Link>
      )}
    </details>
  );
}
