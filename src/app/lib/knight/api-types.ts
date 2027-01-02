import type { GameMode } from "@/components/game-mode/mode";

export const KNIGHT_MAX_MESSAGE = 2000;
export const KNIGHT_ACTION_TTL_MS = 30 * 60_000;
/** After this long without a turn, the model starts from a fresh context (and a feedback snapshot stops there). */
export const KNIGHT_IDLE_RESET_MS = 8 * 60 * 60 * 1000;

export interface KnightQuota {
  dailyLimit: number;
  remainingDaily: number;
  perMinuteLimit: number;
  resetAtIso: string;
  retryAfterSec?: number;
}

export type KnightCardStatus = "pending" | "executed" | "cancelled" | "expired" | "failed";

export interface KnightPublicCard {
  actionId: string;
  toolName: string;
  title: string;
  summary: string;
  impact: string;
  severity: "warning" | "danger";
  targetLabel?: string;
  status: KnightCardStatus;
  resolutionSummary?: string;
}

export interface KnightVisualAmmoRound {
  name: string;
  shortName: string;
  damage: number;
  projectiles: number;
  penetration: number;
  armorDamagePercent?: number;
  priceRUB?: number | null;
  source?: string | null;
  fleaBanned?: boolean;
}

export interface KnightVisualAmmoChart {
  kind: "ammo_chart";
  caliber: string;
  weaponName?: string;
  url?: string;
  rounds: KnightVisualAmmoRound[];
}

export interface KnightVisualItem {
  kind: "item";
  name: string;
  shortName?: string;
  url?: string;
  image?: string;
  slots?: number;
  fleaPriceRUB?: number | null;
  fleaNetRUB?: number | null;
  fleaFeeRUB?: number | null;
  /** A flea that trades in another currency: its lowest listing there, shown apart from trader roubles. */
  fleaForeign?: { amount: number; currency: "EUR" | "USD" };
  bestTraderName?: string | null;
  bestTraderRUB?: number | null;
  bestSellSource?: string | null;
  bestSellRUB?: number | null;
  perSlotRUB?: number | null;
  change48hPercent?: number | null;
  fleaStatus?: string | null;
  neededTotal?: number;
  neededFir?: number;
  /** Quests only the wiki has so far that mention it, which the needed counts leave out. */
  wikiQuests?: string[];
  neededQuests?: string[];
  completedQuests?: string[];
  progressKnown?: boolean;
}

export interface KnightVisualItemListRow {
  name: string;
  shortName?: string;
  url?: string;
  image?: string;
  count: number;
  unitSellRUB?: number | null;
  lineSellRUB?: number | null;
  unitBuyRUB?: number | null;
  lineBuyRUB?: number | null;
  neededTotal?: number;
  neededFir?: number;
  /** Quests only the wiki has so far that mention it, which the needed counts leave out. */
  wikiQuests?: string[];
}

export interface KnightVisualItemList {
  kind: "item_list";
  totalSellRUB?: number | null;
  totalBuyRUB?: number | null;
  rows: KnightVisualItemListRow[];
}

export interface KnightVisualBuildPart {
  slot: string;
  name: string;
  priceRUB?: number | null;
  source?: string | null;
  image?: string;
}

export interface KnightVisualBuild {
  kind: "build";
  name: string;
  weaponName: string;
  caliber?: string;
  weaponImage?: string;
  shareUrl?: string;
  weaponUrl?: string;
  costRUB?: number | null;
  budgetLeftRUB?: number | null;
  ergonomics?: number | null;
  recoilVertical?: number | null;
  recoilHorizontal?: number | null;
  weightKg?: number | null;
  ammo?: {
    name: string;
    damage?: number | null;
    penetration?: number | null;
    priceRUB?: number | null;
    source?: string | null;
  };
  parts: KnightVisualBuildPart[];
  problems?: string[];
  requiredTasks?: string[];
}

export interface KnightVisualWeapon {
  kind: "weapon";
  name: string;
  shortName?: string;
  caliber?: string;
  fireRate?: number | null;
  image?: string;
  url?: string;
  ammoPageUrl?: string;
  ergonomics?: number | null;
  recoilVertical?: number | null;
  recoilHorizontal?: number | null;
  weightKg?: number | null;
  priceRUB?: number | null;
}

export interface KnightVisualMapPin {
  kind: "extract" | "boss" | "transit" | "waypoint";
  label: string;
  x: number;
  z: number;
  detail?: string;
}

export interface KnightVisualMap {
  kind: "map";
  mapKey: string;
  mapName: string;
  title?: string;
  planKind?: "sketch" | "raid";
  url?: string;
  shareUrl?: string;
  route?: { x: number; z: number }[];
  pins: KnightVisualMapPin[];
  bosses?: { name: string; spawnChance: number }[];
  quests?: { id: string; name: string; trader?: string }[];
  extractCount?: number;
  routeDistance?: number | null;
}

export interface KnightVisualQuest {
  kind: "quest";
  name: string;
  trader?: string;
  url?: string;
  minLevel?: number | null;
  maps?: string[];
  kappa?: boolean;
  lightkeeper?: boolean;
  faction?: string | null;
  state?: "completed" | "available" | "locked" | "failed" | string;
  objectives: { description: string; done?: boolean; optional?: boolean }[];
  neededItems?: { name: string; count: number; fir?: boolean }[];
}

export interface KnightVisualQuestProgress {
  kind: "quest_progress";
  level?: number | null;
  faction?: string | null;
  completedCount: number;
  totalCount?: number | null;
  availableCount?: number | null;
  objectivesDoneCount?: number;
  kappaDone?: number;
  kappaTotal?: number;
  availableQuests: { name: string; trader?: string; maps?: string[] }[];
  url?: string;
}

export type KnightVisual =
  | KnightVisualAmmoChart
  | KnightVisualItem
  | KnightVisualItemList
  | KnightVisualBuild
  | KnightVisualWeapon
  | KnightVisualMap
  | KnightVisualQuest
  | KnightVisualQuestProgress;

export interface KnightDisplayMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: number;
  cards?: KnightPublicCard[];
  toolsUsed?: string[];
  visuals?: KnightVisual[];
  /** The player's rating of a saved reply, if they gave one. */
  feedback?: KnightFeedbackRating;
}

export interface KnightStateResponse extends KnightHistoryResponse {
  pendingCards: KnightPublicCard[];
  quota: KnightQuota;
  configured: boolean;
  playerSummary?: {
    gameMode: GameMode;
    level?: number | null;
    faction?: string | null;
  };
}

export interface KnightHistoryResponse {
  messages: KnightDisplayMessage[];
  hasEarlier: boolean;
}

export interface KnightChatRequest {
  message: string;
  gameMode?: GameMode;
}

export type KnightSseEvent =
  | { type: "tool"; name: string; label: string }
  | { type: "visual"; visual: KnightVisual }
  | { type: "delta"; text: string }
  | {
      type: "done";
      message: KnightDisplayMessage;
      pendingCards: KnightPublicCard[];
      quota: KnightQuota;
    }
  | {
      type: "error";
      code: string;
      message: string;
      retryAfterSec?: number;
      quota?: KnightQuota;
    };

export interface KnightConfirmRequest {
  actionId: string;
  decision: "accept" | "deny";
}

export interface KnightConfirmResponse {
  actionId: string;
  status: Exclude<KnightCardStatus, "pending"> | "not_found" | "already_settled";
  summary: string;
  systemMessage?: KnightDisplayMessage;
  pendingCards: KnightPublicCard[];
}

export interface KnightClearResponse {
  cleared: true;
  quota: KnightQuota;
}

// ---------- response feedback (thumbs up / down) ----------

export type KnightFeedbackRating = "up" | "down";

/** Why a reply was unhelpful: a closed list, so nothing typed lands here. */
export const KNIGHT_FEEDBACK_REASONS = ["wrong_stats", "wrong_quest_map", "did_not_follow", "broken_card_link", "other"] as const;
export type KnightFeedbackReason = (typeof KNIGHT_FEEDBACK_REASONS)[number];

export const KNIGHT_FEEDBACK_REASON_LABELS: Record<KnightFeedbackReason, string> = {
  wrong_stats: "Wrong stats/prices",
  wrong_quest_map: "Wrong quest/map info",
  did_not_follow: "Didn't do what I asked",
  broken_card_link: "Broken link/card",
  other: "Other",
};

/** An optional note on a rating, at most this many characters. */
export const KNIGHT_FEEDBACK_COMMENT_MAX = 500;

export function isKnightFeedbackReason(value: unknown): value is KnightFeedbackReason {
  return typeof value === "string" && (KNIGHT_FEEDBACK_REASONS as readonly string[]).includes(value);
}

export interface KnightFeedbackRequest {
  messageId: string;
  rating: KnightFeedbackRating;
  reason?: KnightFeedbackReason | null;
  comment?: string | null;
}

export interface KnightFeedbackResponse {
  saved: true;
  rating: KnightFeedbackRating;
  /** Whether a snapshot was kept for review (off while no reviewer is set up). */
  snapshotStored: boolean;
  /** True the first time this reply was rated, false for a flip or a note. */
  created: boolean;
}

export interface KnightFeedbackDeleteResponse {
  deleted: true;
}
