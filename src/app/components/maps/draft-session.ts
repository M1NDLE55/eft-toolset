"use client";

import { useState } from "react";
import type { RaidPlan } from "@/app/lib/maps/types";
import { clearDraft, readDraft, useDraft, writeDraft } from "@/app/lib/maps/draft-store";
import { EMPTY_HISTORY, recordChange, redoStep, undoStep, type PlanHistory } from "@/app/lib/maps/history";
import type { EditorSession } from "./plan-editor";

interface Storage {
  /** The document as shown now. */
  plan: RaidPlan;
  /** The document as stored now (read fresh, as several changes can land before a render). */
  read: () => RaidPlan;
  write: (plan: RaidPlan) => void;
  /**
   * Layers kept outside the document (a map page's layer choice, which outlives each sketch):
   * shown in place of its own, and handed changes to them. A layer change alone isn't stored.
   */
  layers?: { value: string[]; write: (ids: string[]) => void };
}

/**
 * An editor session over a document kept whole in this browser: every change is stored at once,
 * with undo for this page's changes. `reset` drops the undo history.
 */
export function useStoredSession({ plan: shownPlan, read, write, layers }: Storage) {
  const [history, setHistory] = useState<PlanHistory>(EMPTY_HISTORY);
  const [error, setError] = useState("");
  const plan: RaidPlan = layers ? { ...shownPlan, enabledLayers: layers.value } : shownPlan;

  function current(): RaidPlan {
    const saved = read();
    return layers ? { ...saved, enabledLayers: layers.value } : saved;
  }

  function persist(next: RaidPlan): string | null {
    try {
      if (layers) {
        if (next.enabledLayers !== plan.enabledLayers) layers.write(next.enabledLayers);
        const saved = read();
        const same = next.name === saved.name && next.route === saved.route && next.drawings === saved.drawings && next.notes === saved.notes;
        if (same) {
          setError("");
          return null;
        }
      }
      write(next);
      setError("");
      return null;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Couldn't keep this in browser storage.";
      setError(message);
      return message;
    }
  }

  function step(move: typeof undoStep) {
    const result = move(history, current());
    if (!result) return;
    setHistory(result.history);
    persist(result.plan);
  }

  const editor: Omit<EditorSession, "share"> = {
    plan,
    readOnly: false,
    apply: (next, options) => {
      const previous = current();
      const refused = persist(next);
      if (!refused && options.undoable !== false) setHistory((value) => recordChange(value, previous));
      return refused;
    },
    undo: () => step(undoStep),
    redo: () => step(redoStep),
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };

  return { plan, editor, error, reset: () => setHistory(EMPTY_HISTORY) };
}

/**
 * An editor session over a draft (src/app/lib/maps/draft-store.ts): unsaved work, kept in this
 * browser at once. `clear` drops the draft and the undo history.
 */
export function useDraftSession(slot: string, { initial, layers }: { initial: RaidPlan; layers?: Storage["layers"] }) {
  const stored = useDraft(slot);
  const session = useStoredSession({
    plan: stored ?? initial,
    read: () => readDraft(slot) ?? initial,
    write: (next) => writeDraft(slot, next),
    layers,
  });
  return {
    ...session,
    /** Whether anything is stored for this slot yet. */
    started: Boolean(stored),
    clear() {
      clearDraft(slot);
      session.reset();
    },
  };
}
