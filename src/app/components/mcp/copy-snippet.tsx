"use client";

import { useState, useSyncExternalStore } from "react";
import { trackUsage } from "@/app/lib/usage/track";
import { Check, ClipboardCopy } from "lucide-react";
import { copyText } from "@/app/lib/browser/clipboard";
import { MCP_PATH } from "@/app/lib/mcp/catalog";
import { SITE_ORIGIN } from "@/app/lib/site";

const ENDPOINT_TOKEN = "{endpoint}";

function subscribe() {
  return () => undefined;
}

function useEndpoint() {
  return useSyncExternalStore(
    subscribe,
    () => `${window.location.origin}${MCP_PATH}`,
    () => `${SITE_ORIGIN}${MCP_PATH}`
  );
}

export function CopySnippet({ template, label }: { template: string; label: string }) {
  const endpoint = useEndpoint();
  const text = template.replaceAll(ENDPOINT_TOKEN, endpoint);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  return (
    // On phones long lines wrap (no sideways scroll), and Copy is a fixed square in the corner rather
    // than a strip as tall as the snippet.
    <div className="relative flex items-stretch border border-line bg-panel">
      <pre className="min-w-0 flex-1 overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed text-ink-strong max-sm:pr-13 max-sm:whitespace-pre-wrap max-sm:wrap-anywhere">
        <code>{text}</code>
      </pre>
      <button
        type="button"
        onClick={() =>
          void copyText(text).then(
            () => {
              setStatus("copied");
              trackUsage("mcp.setup_copy");
            },
            () => setStatus("failed")
          )
        }
        aria-label={`Copy ${label}`}
        title={status === "failed" ? "Copy failed. Select the text instead." : `Copy ${label}`}
        className="flex w-11 shrink-0 items-center justify-center border-l border-line text-accent max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:h-11 max-sm:border-b max-sm:bg-panel hover:bg-raised hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent"
      >
        {status === "copied" ? <Check className="h-4 w-4" /> : <ClipboardCopy className="h-4 w-4" />}
      </button>
      <span role="status" className="sr-only">
        {status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : ""}
      </span>
    </div>
  );
}
