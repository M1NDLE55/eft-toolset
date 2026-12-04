import { createFileRoute, Outlet } from "@tanstack/react-router";
import { MapsLayout } from "@/app/maps/maps-layout";

export const Route = createFileRoute("/maps")({
  component: () => (
    <MapsLayout>
      <Outlet />
    </MapsLayout>
  ),
});
