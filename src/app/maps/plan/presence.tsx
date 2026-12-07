"use client";

import { Bot, Eye } from "lucide-react";
import type { SessionView } from "@/app/lib/account-sync/plan-session";
import type { Presence } from "@/app/lib/durable/live-protocol";

const PRESENCE_COLORS = ["#78b6d2", "#e2a852", "#9bc878", "#d46b6b", "#c58ad6", "#f0f0f0"];

/** A stable colour per member key, for their chip and the outline around what they're editing. */
export function presenceColor(key: string) {
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
}

/** What others are editing, as outline colours keyed by item ("note:<id>", "wp:<id>"). */
export function highlightsOf(presence: Presence[], myKey: string | null): Map<string, string> {
  const highlights = new Map<string, string>();
  for (const entry of presence) if (entry.editing && entry.key !== myKey) highlights.set(entry.editing, presenceColor(entry.key));
  return highlights;
}

function initials(name: string) {
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

const SHOWN = 4;

/**
 * Who else is here (§11.6), for the header beside "Live": a badge per other member (their
 * initials on their colour, the colour of their pointer on the map; a bot for an AI agent) and a count of anonymous viewers. You aren't
 * shown, so on your own there's nothing. Changes only on connect, disconnect and selection.
 */
export function PresenceStack({ view }: { view: SessionView }) {
  const others = view.presence.filter((entry) => !(entry.key === view.myKey && entry.via === "web"));
  if (others.length === 0 && view.anonymous === 0) return null;
  const label = (entry: Presence) =>
    `${entry.name} · ${entry.role}${entry.via === "mcp" ? ` · via AI${entry.client ? ` (${entry.client})` : ""}` : ""}${entry.editing ? " · editing" : ""}`;
  const hidden = others.slice(SHOWN);
  return (
    <div className="flex items-center gap-1.5 normal-case tracking-normal" aria-label="Also here">
      <ul className="flex items-center -space-x-0.5">
        {others.slice(0, SHOWN).map((entry) => (
          <li
            key={`${entry.key}:${entry.via}`}
            title={label(entry)}
            className="flex size-6 items-center justify-center text-[10px] font-bold text-[#0b0b0b] ring-2 ring-base"
            style={{ backgroundColor: presenceColor(entry.key) }}
          >
            {entry.via === "mcp" ? <Bot className="h-3.5 w-3.5" aria-hidden /> : initials(entry.name)}
            <span className="sr-only">{label(entry)}</span>
          </li>
        ))}
        {hidden.length > 0 && (
          <li title={hidden.map(label).join("\n")} className="flex h-6 items-center bg-raised-2 px-1.5 text-[10px] font-bold text-ink-mid ring-2 ring-base">
            +{hidden.length}
          </li>
        )}
      </ul>
      {view.anonymous > 0 && (
        <span className="flex items-center gap-1 text-xs text-ink-mid" title="People watching through a view link">
          <Eye className="h-3.5 w-3.5" aria-hidden /> {view.anonymous}
        </span>
      )}
    </div>
  );
}
