import { PLAN_LIMITS, USER_LIMITS } from "@/app/lib/durable/limits";

/** The most raid plans a browser saves: what an account owns, so a browser's plans always fit in one. */
export const MAX_PLANS = USER_LIMITS.ownedPlans;
/** The most plans read back from browser storage: the cap before it matched the account's (see MAX_STORED_BUILDS). */
export const MAX_STORED_PLANS = 500;
export const MAX_PLAN_ID_LENGTH = 160;
export const MAX_PLAN_NAME_LENGTH = 120;
export const MAX_MAP_KEY_LENGTH = 80;
/*
 * What a plan may hold when it's read: from browser storage, a share link or a plan file. These are
 * the caps from before the editor matched the account's, so older plans still open; PLAN_EDIT_LIMITS
 * is what the editor lets a plan grow to.
 */
export const MAX_ROUTE_POINTS = 500;
export const MAX_DRAWINGS = 500;
export const MAX_POINTS_PER_DRAWING = 5_000;
export const MAX_TOTAL_DRAWING_POINTS = 20_000;
export const MAX_NOTES = 500;
export const MAX_NOTE_TITLE_LENGTH = 120;
export const MAX_NOTE_BODY_LENGTH = 2_000;
export const MAX_LAYERS = 200;
export const MAX_LAYER_ID_LENGTH = 120;
export const MAX_COORDINATE = 1_000_000;

/**
 * What the editor lets a plan grow to: an account plan's caps (PLAN_LIMITS), so every plan made in
 * a browser can move to an account. A plan already past one keeps what it has; only adding stops.
 */
export const PLAN_EDIT_LIMITS = {
  routePoints: PLAN_LIMITS.maxRoutePoints,
  drawings: PLAN_LIMITS.maxDrawings,
  pointsPerDrawing: PLAN_LIMITS.maxPointsPerDrawing,
  drawingPoints: PLAN_LIMITS.maxDrawingPoints,
  notes: PLAN_LIMITS.maxNotes,
  noteBodyLength: PLAN_LIMITS.maxNoteBodyLength,
} as const;
