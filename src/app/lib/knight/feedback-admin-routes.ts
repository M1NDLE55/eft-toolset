// The Knight feedback review API, for accounts listed in KNIGHT_FEEDBACK_ADMIN_USER_IDS (404 for
// everyone while it is empty): GET /api/admin/knight-feedback (a filtered page of ratings), and
// GET, PATCH ({ reviewed }) and DELETE /api/admin/knight-feedback/<id>. Answers are never cached.
import { clientIp } from "@/app/lib/api/rate-limit";
import { MemoryBuckets, type BucketLimit } from "@/app/lib/api/rate-limit-store";
import { setSessionCookies } from "@/app/lib/account/server";
import { knightFeedbackObject } from "@/app/lib/durable/access";
import { bindings, fail, json, limitIp, readJson, requireSameOrigin, route, RouteError, unwrapOutcome } from "@/app/lib/sharing/server/http";
import { adminGate, knightFeedbackAdminIds } from "@/app/lib/usage/admin";
import { isKnightFeedbackReason } from "./api-types.ts";

export const KNIGHT_FEEDBACK_ADMIN_PATH = "/api/admin/knight-feedback";
const ITEM_PATH = /^\/api\/admin\/knight-feedback\/([A-Za-z0-9_-]{1,64})$/;
const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
/** Clicking through a review queue: plenty for a person, and it stops a loop. */
const REVIEWER_LIMIT: BucketLimit = { burst: 60, refillPerSecond: 1 };
const reviewers = new MemoryBuckets();

/** The reviewer's session, or an answer: 404 while off, 401 signed out, 403 for anyone else. */
async function requireReviewer(request: Request) {
  const ip = clientIp(request);
  if (ip !== null) {
    const budget = reviewers.consume(`knight-feedback:${ip}`, REVIEWER_LIMIT, 1);
    if (!budget.allowed) fail("rate_limited", "Too many requests.", { retryAfterSeconds: budget.retryAfterSeconds });
  }
  await limitIp(request, "web");
  const gate = await adminGate(request, knightFeedbackAdminIds());
  switch (gate.kind) {
    case "off":
      return fail("not_found", "Not found.");
    case "unavailable":
      throw new RouteError(json({ error: { code: "unavailable", message: "Your account can't be checked right now." } }, 503));
    case "signed_out":
      return fail("unauthenticated", "Sign in to review Knight feedback.");
    case "forbidden":
      return fail("forbidden", "This account can't review Knight feedback.");
  }
  return gate;
}

function answer(response: Response, gate: { sealedSession?: string }) {
  return gate.sealedSession ? setSessionCookies(response, gate.sealedSession) : response;
}

function flag(value: string | null) {
  if (value === null || value === "") return undefined;
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return fail("invalid", "Flags are true or false.");
}

/** GET /api/admin/knight-feedback?rating=&reason=&unreviewed=&hasTrace=&cursor=&limit= */
export function getKnightFeedbackList(request: Request) {
  return route(async () => {
    const gate = await requireReviewer(request);
    const params = new URL(request.url).searchParams;
    const rating = params.get("rating") || undefined;
    if (rating !== undefined && rating !== "up" && rating !== "down") fail("invalid", "rating must be up or down.");
    const reason = params.get("reason") || undefined;
    if (reason !== undefined && !isKnightFeedbackReason(reason)) fail("invalid", "That isn't a feedback reason.");
    const limit = params.get("limit");
    if (limit !== null && !/^\d{1,3}$/.test(limit)) fail("invalid", "limit must be a whole number.");
    const page = unwrapOutcome(
      await knightFeedbackObject(bindings()).list({
        ...(rating ? { rating } : {}),
        ...(reason ? { reason } : {}),
        ...(flag(params.get("unreviewed")) ? { unreviewed: true } : {}),
        ...(flag(params.get("hasTrace")) ? { hasTrace: true } : {}),
        ...(limit !== null ? { limit: Number(limit) } : {}),
        ...(params.get("cursor") ? { cursor: params.get("cursor")! } : {}),
      })
    );
    return answer(json(page), gate);
  }, HEADERS);
}

async function getItem(request: Request, id: string) {
  const gate = await requireReviewer(request);
  const item = await knightFeedbackObject(bindings()).get(id);
  if (!item) fail("not_found", "No feedback with that id.");
  return answer(json(item), gate);
}

async function patchItem(request: Request, id: string) {
  requireSameOrigin(request);
  const gate = await requireReviewer(request);
  const body = await readJson<Record<string, unknown>>(request, 1024);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "reviewed") || typeof body.reviewed !== "boolean") {
    fail("invalid", "Send { reviewed: true } or { reviewed: false }.");
  }
  const item = unwrapOutcome(await knightFeedbackObject(bindings()).setReviewed(id, body.reviewed as boolean));
  return answer(json(item), gate);
}

async function deleteItem(request: Request, id: string) {
  requireSameOrigin(request);
  const gate = await requireReviewer(request);
  if (!(await knightFeedbackObject(bindings()).deleteById(id))) fail("not_found", "No feedback with that id.");
  return answer(json({ deleted: true }), gate);
}

const ITEM_METHODS: Record<string, (request: Request, id: string) => Promise<Response>> = { GET: getItem, PATCH: patchItem, DELETE: deleteItem };

/** The handler for /api/admin/knight-feedback/<id>, or undefined for any other path. */
export function knightFeedbackItemEndpoint(request: Request): ((request: Request) => Promise<Response>) | undefined {
  const match = ITEM_PATH.exec(new URL(request.url).pathname);
  if (!match) return undefined;
  const handler = ITEM_METHODS[request.method];
  if (!handler) {
    return async () => new Response(null, { status: 405, headers: { Allow: Object.keys(ITEM_METHODS).join(", "), ...HEADERS } });
  }
  return (incoming) => route(() => handler(incoming, match[1]), HEADERS);
}

/** Clears the reviewers' request budgets. For tests. */
export function resetKnightFeedbackReviewers() {
  reviewers.clear();
}
