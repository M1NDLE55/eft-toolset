import type { GameMode } from "@/components/game-mode/mode";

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

export interface KnightDisplayMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: number;
  cards?: KnightPublicCard[];
  toolsUsed?: string[];
}

export interface KnightStateResponse {
  messages: KnightDisplayMessage[];
  pendingCards: KnightPublicCard[];
  quota: KnightQuota;
  configured: boolean;
  playerSummary?: {
    gameMode: GameMode;
    level?: number | null;
    faction?: string | null;
  };
}

export interface KnightChatRequest {
  message: string;
  gameMode?: GameMode;
}

export type KnightSseEvent =
  | { type: "tool"; name: string; label: string }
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
  status: "executed" | "cancelled" | "not_found" | "expired" | "already_settled" | "failed";
  summary: string;
  systemMessage?: KnightDisplayMessage;
  pendingCards: KnightPublicCard[];
}

export interface KnightClearResponse {
  cleared: true;
  quota: KnightQuota;
}
