"use client";

import { useState } from "react";
import { PencilRuler } from "lucide-react";
import { activeLibrary, useAccountView } from "@/app/lib/account-sync/account-session";
import { hasMarks, mapDraftSlot, useDraft } from "@/app/lib/maps/draft-store";
import { readSketchMarks, type SketchMarks, type SketchSource } from "@/app/lib/briefing/sketch-source";
import { useLocalDocuments } from "@/app/components/maps/saved-documents";
import { focusRing } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";

interface Choice {
  key: string;
  name: string;
  detail: string;
  source: SketchSource;
}

const rowClass = cn(
  "flex w-full items-center gap-3 border border-line-2 bg-base px-3 py-2.5 text-left transition-colors hover:border-accent hover:bg-accent-deep disabled:opacity-50",
  focusRing
);

/** The sketches of one map the user can bring into a raid: their unsaved drawing there, and saved sketches. */
export function useSketchChoices(mapKey: string): Choice[] {
  const draft = useDraft(mapDraftSlot(mapKey));
  const local = useLocalDocuments("sketch").filter((plan) => plan.mapKey === mapKey);
  const account = useAccountView();
  const choices: Choice[] = [];
  if (draft && hasMarks(draft)) {
    choices.push({ key: "draft", name: "Your unsaved drawing", detail: "On the map page", source: { kind: "draft", mapKey } });
  }
  if (account) {
    for (const plan of account.cachedPlans) {
      if (plan.documentKind === "sketch" && plan.mapKey === mapKey) {
        choices.push({ key: plan.planId, name: plan.name, detail: "Sketch", source: { kind: "account", planId: plan.planId } });
      }
    }
  } else {
    for (const plan of local) choices.push({ key: plan.id, name: plan.name, detail: "Sketch", source: { kind: "local", id: plan.id } });
  }
  return choices;
}

/** Picks a sketch of the map to copy onto a briefing's map. */
export function SketchPicker({ mapKey, onPick }: { mapKey: string; onPick: (marks: SketchMarks, name: string) => void }) {
  const choices = useSketchChoices(mapKey);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (choices.length === 0) {
    return <p className="text-sm text-ink-muted">You have no sketches of this map yet. Draw on it on the Maps page, or right here.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1.5">
        {choices.map((choice) => (
          <li key={choice.key}>
            <button
              type="button"
              disabled={busy !== null}
              className={rowClass}
              onClick={() => {
                setBusy(choice.key);
                setError("");
                readSketchMarks(choice.source, activeLibrary())
                  .then((marks) => {
                    if (marks) onPick(marks, choice.name);
                    else setError("That sketch isn't in this browser yet. Open it once, then try again.");
                  })
                  .catch(() => setError("That sketch couldn't be read."))
                  .finally(() => setBusy(null));
              }}
            >
              <PencilRuler className="h-4 w-4 shrink-0 text-accent" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold text-ink-strong">{choice.name}</span>
                <span className="text-3xs uppercase tracking-widest text-ink-muted">{busy === choice.key ? "Loading…" : choice.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
