import { preconnect, preload } from "react-dom";
import type { Metadata } from "@/app/lib/seo/metadata";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { MapWorkspace } from "@/app/components/maps/map-workspace";
import { MapGuide, MapGuideStrip } from "@/app/components/maps/map-guide";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { mapFaq, type MapGuide as Guide, type MapGuideFacts } from "@/app/lib/seo/map";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import type { GameMode } from "@/components/game-mode/mode";
import { UndrawnMapPage, type UndrawnMapPageData } from "./undrawn-map-page";

/** A map page: the interactive map, then its written guide (read on the server: seasonal PVP's data in that mode, PVP's otherwise). */
export type MapPageData = DrawnMapPageData | UndrawnMapPageData;

interface DrawnMapPageData {
  kind: "drawn";
  /** The mode the page was rendered for. */
  gameMode: GameMode;
  mapKey: string;
  facts: MapGuideFacts;
  guide: Guide;
  metadata: Metadata;
}

export function MapPage({ data }: { data: MapPageData }) {
  if (data.kind === "undrawn") return <UndrawnMapPage data={data} />;
  return <DrawnMapPage data={data} />;
}

function DrawnMapPage({ data: { gameMode, mapKey, facts, guide } }: { data: DrawnMapPageData }) {
  useServerModeSync(gameMode);
  const config = getMapConfig(mapKey)!;
  if (config.svgPath) preload(config.svgPath, { as: "fetch", crossOrigin: "anonymous" });
  // The layout already connects to the usual asset host; some maps' tiles are on another one.
  if (config.tilePath) preconnect(new URL(config.tilePath).origin);
  const faq = mapFaq(config.name, facts, guide);
  return (
    <>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Maps", path: "/maps" },
          { name: `${config.name} map`, path: `/maps/${config.key}` },
        ])}
      />
      <MapWorkspace mapKey={config.key} withGuide hasKeys={guide.keys.length > 0} />
      <MapGuideStrip config={config} hasKeys={guide.keys.length > 0} />
      {faq.length > 0 && <JsonLd data={faqPage(faq)} />}
      <MapGuide config={config} details={facts} guide={guide} faq={faq} />
    </>
  );
}
