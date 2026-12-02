"use client";

import { Share2 } from "lucide-react";
import { useAccountView } from "@/app/lib/account-sync/account-session";
import { useNudge } from "@/app/lib/nudges/use-nudge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AccountItemLinks } from "./account-item-links";

/** Share an item group: view and copy links for groups in the account (signed-out groups have none). */
export function ShareGroup({ name }: { name: string }) {
  const account = useAccountView();
  const record = account?.itemGroups.find((group) => group.name.toLowerCase() === name.toLowerCase());
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" aria-label="Share group">
          <Share2 />
          <span className="max-sm:sr-only">Share</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle className="text-base font-black uppercase tracking-widest text-[#e6d9b8]">Share group</DialogTitle>
          <DialogDescription>
            {record
              ? "A link always shows the group as it is now. Revoke it any time."
              : account
                ? "This group is still saving to your account. Its links can be made once it's there."
                : "Group links need an account: the link always shows the group as it is now, and you can revoke it. When you sign in, you can move the groups in this browser to your account."}
          </DialogDescription>
        </DialogHeader>
        {record ? (
          <AccountItemLinks target={{ type: "item_group", id: record.id }} allowCopy={record.allowCopy} online={account!.status.online} />
        ) : (
          !account && <ShareGroupSignIn />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The sign-in sharing a group needs; it returns to this group's page (groups keep their name when moved). */
function ShareGroupSignIn() {
  const nudge = useNudge("group-share", "gate", true);
  return (
    <Button asChild>
      <a href={nudge.href} onClick={nudge.onClick}>
        Sign in to share
      </a>
    </Button>
  );
}
