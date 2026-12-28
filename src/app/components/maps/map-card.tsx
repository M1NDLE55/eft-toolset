import type { ReactNode } from "react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import type { MapConfig } from "@/app/lib/maps/types";
import { cn } from "@/lib/utils";
import { focusRing } from "./ui";

export function mapPreview(config: MapConfig) {
  if (config.svgPath) return config.svgPath;
  // One central tile at zoom 2 covers the preview without loading a tile grid. A narrow map
  // (Icebreaker) has a single column there, so stay inside its grid.
  const [columns, rows] = config.tileGrid?.["2"] ?? [4, 4];
  return config.tilePath?.replace("{z}/{x}/{y}", `2/${Math.min(1, columns - 1)}/${Math.min(1, rows - 1)}`);
}

export const mapCardClass = cn(
  "group relative isolate flex min-h-24 flex-1 flex-col justify-end gap-1 overflow-hidden bg-well p-3 text-left",
  focusRing
);

export function MapCardBody({ config, children }: { config: MapConfig; children: ReactNode }) {
  const image = mapPreview(config);
  return (
    <>
      {image && <Image src={image} alt="" fill className="-z-20 object-cover opacity-75 transition-opacity group-hover:opacity-100" />}
      <span aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-black via-black/40 to-transparent" />
      <span className="text-sm font-bold text-white">{config.name}</span>
      <span className="text-2xs text-white/85">{children}</span>
    </>
  );
}

export function MapThumbnail({ mapKey, className }: { mapKey: string; className?: string }) {
  const config = getMapConfig(mapKey);
  const image = config && mapPreview(config);
  return image ? (
    <Image src={image} alt="" width={96} height={60} className={cn("h-14 w-24 shrink-0 border border-line object-cover", className)} />
  ) : null;
}

export function MapDirectory({ entries }: {
  entries: { key: string; name: string; href: string; label: string }[];
}) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {entries.map((entry) => (
        <li key={entry.key}>
          <Link href={entry.href} className={cn("flex h-full items-center gap-2 border border-line bg-panel p-1.5 hover:border-accent", focusRing)}>
            <MapThumbnail mapKey={entry.key} className="size-10 sm:w-14" />
            <span className="flex min-w-0 flex-col">
              <span className="text-xs font-semibold text-ink-strong">{entry.name}</span>
              <span className="text-2xs text-ink-muted">{entry.label}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
