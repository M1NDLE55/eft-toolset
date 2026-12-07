"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { OPEN_SETTINGS_PARAM, settingsOpen } from "@/app/lib/settings/settings-dialog";

const SHOW_MS = 5_000;

/**
 * "You're signed in", on the page a sign-in returned to: the sign-in routes add ?account=signed-in
 * to it. Read once, then dropped from the address bar. The Settings window shows its own notice
 * instead.
 */
export function SignedInNotice() {
  const router = useRouter();
  const [show, setShow] = useState(false);

  useEffect(() => {
    const take = () => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("account") !== "signed-in") return;
      // Back in the Settings window (or about to be): its Account section says it instead.
      if (settingsOpen() || url.searchParams.has(OPEN_SETTINGS_PARAM)) return;
      url.searchParams.delete("account");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      setShow(true);
    };
    take();
    return router.subscribe("onResolved", take);
  }, [router]);

  useEffect(() => {
    if (!show) return;
    const timer = window.setTimeout(() => setShow(false), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [show]);

  if (!show) return null;
  return (
    <div
      role="status"
      className="fixed bottom-3 left-3 z-1100 flex items-center gap-2 border border-emerald-900/60 bg-[#0b130e] px-3 py-2 text-xs text-emerald-200 shadow-lg"
    >
      <Check className="h-3.5 w-3.5" aria-hidden />
      You&apos;re signed in.
      <button type="button" onClick={() => setShow(false)} className="text-emerald-300/70 hover:text-emerald-100" title="Close">
        <X className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">Close</span>
      </button>
    </div>
  );
}
