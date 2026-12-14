import { createFileRoute } from "@tanstack/react-router";
import { ADMIN_KNIGHT_FEEDBACK_METADATA, AdminKnightFeedbackPage } from "@/app/admin/knight-feedback-page";
import { pageHead } from "@/app/lib/seo/metadata";

// The page holds no data: it fetches /api/admin/knight-feedback, which checks the reviewer's session.
export const Route = createFileRoute("/admin/knight-feedback")({
  staticData: { pageHead: true },
  head: () => pageHead({ own: ADMIN_KNIGHT_FEEDBACK_METADATA }),
  headers: () => ({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }),
  component: AdminKnightFeedbackPage,
});
