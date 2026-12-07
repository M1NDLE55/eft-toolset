"use client";

import { useState } from "react";
import { DoorOpen } from "lucide-react";
import { QuestCompleteList } from "@/app/components/quests/quest-tracker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { headerAction } from "./share-live";

export interface EndRaid {
  /** What closing does to the briefing, for the dialog to say. */
  note: string;
  /** Closes the raid: clears it or keeps it, then leaves. */
  onClose: () => void;
}

/**
 * "End raid": marks which of the raid's quests got done (saved to the player's quest progress
 * as they're ticked), then closes the raid. Needs the workspace's QuestTrackingProvider.
 */
export function EndRaidButton({ quests, endRaid }: { quests: { id: string; name: string; color: string }[]; endRaid: EndRaid }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={headerAction} title="End this raid and mark what you completed" onClick={() => setOpen(true)}>
        <DoorOpen className="h-4 w-4" aria-hidden />
        <span className="max-sm:sr-only">End raid</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col">
          <DialogHeader>
            <DialogTitle>End raid</DialogTitle>
            <DialogDescription>Tick the quests you completed this raid. {endRaid.note}</DialogDescription>
          </DialogHeader>
          <div className="-mx-1 min-h-0 overflow-y-auto px-1 pb-1">
            {quests.length > 0 ? (
              <QuestCompleteList quests={quests} />
            ) : (
              <p className="text-sm text-ink-muted">No quests were picked for this raid.</p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Back to the raid
            </Button>
            <Button
              onClick={() => {
                setOpen(false);
                endRaid.onClose();
              }}
            >
              Close raid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
