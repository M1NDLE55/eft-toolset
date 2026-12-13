import { useState } from "react";
import Link from "@/app/lib/navigation/link";
import type { Metadata } from "@/app/lib/seo/metadata";
import { CopySnippet } from "@/app/components/mcp/copy-snippet";
import { McpToolGroup } from "@/app/components/mcp/tool-group";
import { MCP_TOOL_GROUPS, MCP_TOOL_NAMES } from "@/app/lib/mcp/catalog";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";

export const MCP_PAGE_METADATA: Metadata = {
  title: "AI assistants (MCP)",
  description:
    "Connect your assistant to EFT Toolset with MCP. Check prices, track quests, save builds and item groups, and collaborate on raid plans.",
  alternates: { canonical: "/mcp" },
};

const CLIENTS = [
  {
    name: "Claude web and desktop",
    note: "Under Customize → Connectors, choose Add → Add custom connector. Paste the server URL above, continue with OAuth and connect. On a team plan, an admin may need to add it first.",
  },
  {
    name: "Claude Code",
    note: "Run this command in your terminal. In Claude Code, open /mcp, select eft-toolset and choose Authenticate.",
    template: "claude mcp add --transport http eft-toolset {endpoint}",
  },
  {
    name: "VS Code",
    note: "Add the server to .vscode/mcp.json, then start it from the editor and sign in.",
    template: `{
  "servers": {
    "eft-toolset": { "type": "http", "url": "{endpoint}" }
  }
}`,
  },
  {
    name: "Cursor",
    note: "Add the server to .cursor/mcp.json for this project or ~/.cursor/mcp.json for all projects. Connect and sign in.",
    template: `{
  "mcpServers": {
    "eft-toolset": { "url": "{endpoint}" }
  }
}`,
  },
  {
    name: "Local-only clients",
    note: "With Node.js installed, use mcp-remote to bridge a local stdio client to the hosted server. This configuration runs the bridge through npx.",
    template: `{
  "mcpServers": {
    "eft-toolset": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "{endpoint}"]
    }
  }
}`,
  },
];

const EXAMPLES = [
  "Where should I sell two GPUs and a bitcoin in PVE?",
  "Which items should I keep for my available quests?",
  "Plan a Customs run for my active quests and give me a link to review.",
  "Save an item group called Medical supplies to my library with five Salewas.",
];

function Connection() {
  const [index, setIndex] = useState(0);
  const client = CLIENTS[index];
  return (
    <section aria-labelledby="connect" className="flex flex-col gap-3 border border-line bg-well p-4">
      <h2 id="connect" className={SECTION_HEADING}>
        Connect your assistant
      </h2>
      <div id="endpoint">
        <CopySnippet template="{endpoint}" label="server URL" />
      </div>
      <p className="text-xs leading-relaxed text-ink-soft">
        Streamable HTTP · Sign in with a free EFT Toolset account via OAuth. No API key needed.
      </p>
      <label className="flex flex-wrap items-center gap-3 text-sm font-bold text-ink-strong">
        Client
        <select
          className="min-h-11 min-w-0 flex-1 border border-line-2 bg-panel px-3 text-sm font-normal text-ink-strong"
          value={index}
          onChange={(event) => setIndex(Number(event.target.value))}
        >
          {CLIENTS.map(({ name }, i) => (
            <option key={name} value={i}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div aria-live="polite" className="grid gap-3 text-sm leading-relaxed text-ink-body">
        <p>{client.note}</p>
        {client.template && <CopySnippet key={client.name} template={client.template} label={client.name + " setup"} />}
      </div>
    </section>
  );
}

export function McpPage() {
  return (
    <main className={PAGE_MAIN}>
      <article className={PAGE_COLUMN}>
        <PageHeader
          title="AI assistants (MCP)"
          intro={
            <>
              Connect your own assistant to EFT Toolset through the Model Context Protocol (MCP). To chat here without
              setup, open{" "}
              <Link href="/knight" className="text-accent-hi underline underline-offset-2">
                Knight
              </Link>
              .
            </>
          }
        />
        <Connection />
        <section
          id="results"
          aria-labelledby="permissions"
          className="flex flex-col gap-2 border-l-2 border-accent pl-4 text-sm leading-relaxed text-ink-body"
        >
          <h2 id="permissions" className={SECTION_HEADING}>
            What your assistant can do
          </h2>
          <p>
            Your assistant can check prices, look up quests and read your library, quest progress and shared plans. It
            can save, share or delete records, change access and reset quest progress. Edits to shared plans go live for
            everyone.
          </p>
          <p>
            Review tool permissions in your client before connecting. If your client lets you choose tools, enable only
            those marked “Read” to prevent changes.
          </p>
        </section>
        <section aria-labelledby="examples" className="flex flex-col gap-3">
          <h2 id="examples" className={SECTION_HEADING}>
            Things to ask
          </h2>
          <ul className="grid gap-px border border-line bg-line text-sm leading-relaxed text-ink-body sm:grid-cols-2">
            {EXAMPLES.map((example) => (
              <li key={example} className="bg-panel p-3">
                {example}
              </li>
            ))}
          </ul>
          <p className="text-sm leading-relaxed text-ink-mid">
            Ask for a share link to preview a build or plan, or an import link to review several items in{" "}
            <Link href="/data" className="text-accent-hi underline underline-offset-2">
              Backup &amp; restore
            </Link>{" "}
            before merging them.
          </p>
        </section>
        <section aria-labelledby="tools" className="flex flex-col gap-3">
          <h2 id="tools" className={SECTION_HEADING}>
            Tool reference · {MCP_TOOL_NAMES.length} tools
          </h2>
          <div className="divide-y divide-line border border-line bg-panel">
            {MCP_TOOL_GROUPS.map((group) => (
              <McpToolGroup key={group.tool} group={group} />
            ))}
          </div>
        </section>
      </article>
    </main>
  );
}
