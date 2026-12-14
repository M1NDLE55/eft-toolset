"use client";

import { useState } from "react";
import Image from "@/app/lib/navigation/image";
import { useRouter } from "@/app/lib/navigation/hooks";
import { LayoutList, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { trackUsage } from "@/app/lib/usage/track";
import { customEncodeURI } from "@/app/lib/URIEncoding";
import { useCatalog } from "@/app/lib/cache/hooks";
import { GROUP_PRESETS } from "@/app/lib/item-groups/presets";
import { createGroupFromPreset, findGroup } from "@/app/lib/item-groups/store";
import type { Group } from "@/app/lib/item-groups/validation";

/** "Add a preset": a list of ready-made groups, each added as a group of the user's own. */
export function PresetPicker({ groups }: { groups: Group[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  const add = (preset: (typeof GROUP_PRESETS)[number]) => {
    try {
      const name = createGroupFromPreset(preset);
      trackUsage("group.create");
      setOpen(false);
      router.push(`/item-groups/${customEncodeURI(name)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add this preset.");
    }
  };

  const choices = (
    <div className="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto px-1">
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <ul className={groups.length ? "flex flex-col gap-2" : "grid gap-3 md:grid-cols-2"}>
        {GROUP_PRESETS.map((preset) => {
          const exists = Boolean(findGroup(groups, preset.name));
          return (
            <li key={preset.id} className="flex items-center gap-3 border border-line bg-panel p-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-strong">
                  {preset.name}
                  <span className="text-xs font-normal text-ink-muted">
                    {preset.items.length} items{exists ? " · you have a group with this name" : ""}
                  </span>
                </span>
                <span className="text-xs text-ink-muted">{preset.description}</span>
                <GroupImages names={preset.items} />
              </div>
              <Button size="sm" onClick={() => add(preset)} aria-label={`Add the ${preset.name} preset`}>
                <Plus /> Add
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  if (!groups.length) {
    return (
      <section className="flex flex-col gap-3" aria-labelledby="starter-groups">
        <h2 id="starter-groups" className="text-xs font-bold uppercase tracking-widest text-accent">Start a watchlist</h2>
        {choices}
      </section>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError("");
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <LayoutList /> Add preset
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a preset</DialogTitle>
          <DialogDescription>Start from a ready-made group. It becomes yours to rename and change.</DialogDescription>
        </DialogHeader>
        {choices}
      </DialogContent>
    </Dialog>
  );
}

export function GroupImages({ names }: { names: readonly string[] }) {
  const { itemsByName } = useCatalog();
  return (
    <span className="flex flex-wrap items-center gap-1" aria-hidden>
      {names.slice(0, 6).map((name) => {
        const image = itemsByName.get(name)?.gridImageLink;
        return image ? (
          <Image key={name} src={image} alt="" width={28} height={28} className="size-7 bg-raised object-contain" />
        ) : (
          <span key={name} className="size-7 bg-raised" />
        );
      })}
    </span>
  );
}
