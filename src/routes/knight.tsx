import { createFileRoute } from "@tanstack/react-router";
import { KnightPage, KNIGHT_PAGE_METADATA } from "@/app/knight/knight-page";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/knight")({
  staticData: { pageHead: true },
  head: () => pageHead({ page: KNIGHT_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  component: KnightPage,
});
