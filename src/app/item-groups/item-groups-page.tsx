"use client";

import { trackUsage } from "@/app/lib/usage/track";
import { useState } from "react";
import { GroupTile } from "@/app/components/item/market-panels";
import { KnightStrip } from "@/app/components/home/knight-strip";
import { useRouter } from "@/app/lib/navigation/hooks";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NameDialog } from "@/components/name-dialog";
import { customEncodeURI } from "@/app/lib/URIEncoding";
import { createGroup, useGroups } from "@/app/lib/item-groups/store";
import { MAX_GROUP_NAME_LENGTH } from "@/app/lib/item-groups/limits";
import { useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { LibraryPlaceLine } from "@/app/components/account/nudges";
import { MAX_GROUPS } from "@/app/lib/item-groups/limits";
import { capMessage } from "@/app/lib/storage/caps";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { GroupImages, PresetPicker } from "./preset-picker";

export function ItemGroupsPage() {
  const router = useRouter();
  const groups = useGroups();
  const hydrated = useHydrated();
  const [now] = useState(() => Date.now());
  const saved = hydrated ? groups.length : 0;
  const atCap = hydrated ? capMessage("item groups", groups.length, MAX_GROUPS) : null;

  return (
    <div className={PAGE_COLUMN}>
      <PageHeader
        title="Item groups"
        intro="Track your loot across watchlists. Totals use the best available sell price for each item."
        actions={
          <div className="flex flex-wrap gap-2">
            {saved > 0 && <PresetPicker groups={groups} />}
            <NameDialog
              trigger={
                <Button>
                  <Plus /> New group
                </Button>
              }
              title="New group"
              description="Name your new item group."
              submitLabel="Create"
              maxLength={MAX_GROUP_NAME_LENGTH}
              onSubmit={(name) => {
                const created = createGroup(name);
                trackUsage("group.create");
                router.push(`/item-groups/${customEncodeURI(created)}`);
              }}
            />
          </div>
        }
      >
        {hydrated && <LibraryPlaceLine placement="groups-list" count={saved} />}
      </PageHeader>

      {atCap && (
        <p role="status" className="border border-accent-line bg-accent-deep px-3 py-2 text-sm text-ink">
          {atCap}
        </p>
      )}

      {!hydrated ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-17 w-full" />
          ))}
        </div>
      ) : groups.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groups.map((group) => (
            <li key={group.name} className="min-w-0">
              <GroupTile group={group} now={now}>
                <GroupImages names={group.items} />
              </GroupTile>
            </li>
          ))}
        </ul>
      ) : (
        <PresetPicker groups={groups} />
      )}
      <KnightStrip layout="groups" />
    </div>
  );
}
