"use client";

import { useState, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { decodeBuildSharePayload } from "@/app/lib/builds/share";
import { findOrCreateBuild } from "@/app/lib/builds/store";
import { MAX_BUILD_NAME_LENGTH } from "@/app/lib/builds/limits";
import { trackUsage } from "@/app/lib/usage/track";

function extractPayload(href: string) {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return null;
  return new URLSearchParams(href.slice(hashIndex + 1)).get("b");
}

/** A builder share link that opens straight into the canvas when it loads in a new tab. */
export function withAutoOpen(href: string) {
  const hashIndex = href.indexOf("#");
  const base = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : href.slice(hashIndex);
  const sep = base.includes("?") ? "&" : "?";
  return base.includes("open=1") ? href : `${base}${sep}open=1${hash}`;
}

/**
 * Link that opens a shared/recommended build straight in the interactive canvas gun builder
 * (`/gun-builder/<id>`) instead of stopping on the "Save to my builds" preview page.
 * Middle-click / new-tab uses `?open=1` so the target tab auto-opens into the canvas too.
 */
export function OpenInBuilderLink({
  href,
  onClick,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);

  async function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const payload = extractPayload(href);
    if (!payload) return;
    event.preventDefault();
    if (opening) return;
    setOpening(true);
    try {
      const decoded = await decodeBuildSharePayload(payload);
      const name = (decoded.name || "Imported build").slice(0, MAX_BUILD_NAME_LENGTH);
      const { build, created } = findOrCreateBuild(name, decoded.weaponId, decoded.root, decoded.ammoId);
      if (created) trackUsage("build.import", { subject: decoded.weaponId });
      router.push(`/gun-builder/${build.id}`);
    } catch {
      // Fall back to the preview page (e.g. if the user is at the saved-builds cap).
      router.push(href);
    } finally {
      setOpening(false);
    }
  }

  return (
    <a href={withAutoOpen(href)} onClick={(event) => void handleClick(event)} aria-busy={opening || undefined} {...rest}>
      {children}
    </a>
  );
}
