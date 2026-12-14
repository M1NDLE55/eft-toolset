"use client";

import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export function SideDrawerContent({
  title,
  description,
  closeLabel = "Close",
  hideOnDesktop,
  className,
  children,
}: {
  title: string;
  description: string;
  closeLabel?: string;
  hideOnDesktop?: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-50 bg-black/65 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          hideOnDesktop && "lg:hidden"
        )}
      />
      <DialogPrimitive.Content
        className={cn(
          "unscaled fixed inset-y-0 right-0 z-50 flex flex-col border-l border-line-2 bg-panel shadow-2xl duration-200 ease-out",
          className,
          hideOnDesktop && "lg:hidden",
          "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
        )}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <DialogPrimitive.Title className="text-xs font-bold uppercase tracking-widest text-ink-low">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label={closeLabel}
            className="inline-flex h-10 w-10 items-center justify-center text-ink-muted transition-colors hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="h-4 w-4" aria-hidden />
          </DialogPrimitive.Close>
        </div>
        <DialogPrimitive.Description className="sr-only">{description}</DialogPrimitive.Description>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
