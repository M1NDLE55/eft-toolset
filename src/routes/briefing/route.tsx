import { createFileRoute, Outlet } from "@tanstack/react-router";
import { BriefingLayout } from "@/app/briefing/briefing-layout";

export const Route = createFileRoute("/briefing")({
  component: () => (
    <BriefingLayout>
      <Outlet />
    </BriefingLayout>
  ),
});
