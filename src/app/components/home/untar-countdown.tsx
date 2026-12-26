"use client";

import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { BACK_BY, BACK_FROM, BANNER_ENDS, clockParts, launchStatus, type LaunchStatus } from "@/app/lib/season/untar-control";
import { useStore } from "@/app/lib/storage/use-store";
import { writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { cn } from "@/lib/utils";

function subscribeSeconds(listener: () => void) {
  const timer = setInterval(listener, 1000);
  return () => clearInterval(timer);
}

const currentSecond = () => Math.floor(Date.now() / 1000);

/** The time to the second, or null on the server and while hydrating: pages are cached, so their HTML can't hold it. */
function useNow() {
  const second = useSyncExternalStore<number | null>(subscribeSeconds, currentSecond, () => null);
  return second === null ? null : second * 1000;
}

/** Only ever saved as true, so the script below takes any saved value as dismissed. */
const DISMISSED_STORE: StoreDefinition<boolean> = {
  key: "eft-toolset:untar-countdown-dismissed",
  version: 1,
  defaultValue: () => false,
  validate: (value: unknown): value is boolean => typeof value === "boolean",
};

/**
 * Hides the banner as the page is parsed when it was dismissed or is over, so it doesn't flash up
 * before hydration removes it: the HTML is cached and the same for everyone.
 */
const HIDE_SCRIPT = `(function(){var s=document.currentScript.parentElement,h=Date.now()>=${BANNER_ENDS};try{h=h||localStorage.getItem(${JSON.stringify(DISMISSED_STORE.key)})!==null}catch(x){}if(h)s.hidden=true})()`;

function localTime(time: number) {
  return new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const COPY: Record<Exclude<LaunchStatus["phase"], "ended">, { line: string; clock: string }> = {
  installing: { line: "The checkpoint is closed while the update installs.", clock: "Until servers can be back" },
  window: { line: "Papers ready. The checkpoint could open any minute.", clock: "Left of planned maintenance" },
  due: { line: "Planned maintenance is over. Still down? It was extended.", clock: "" },
};

/** A UN truck in side view, facing the checkpoint. */
function Truck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 56 28" className={className} aria-hidden>
      <path d="M2 4h33v17H2z" fill="var(--color-ink-bright)" />
      <path d="M37 8h9l7 7v6H37z" fill="var(--color-ink-bright)" />
      <path d="M40 10.5h5l4.5 4.5H40z" fill="var(--color-untar)" />
      <path d="M1 21h53v2.5H1z" fill="var(--color-line-3)" />
      <text x="18.5" y="16.5" textAnchor="middle" fontSize="11" fontWeight="900" fontFamily="Arial, sans-serif" fill="var(--color-well)">
        UN
      </text>
      {[11, 27, 45].map((x) => (
        <g key={x}>
          <circle cx={x} cy="23.5" r="4.5" fill="var(--color-well)" stroke="var(--color-line-3)" />
          <circle cx={x} cy="23.5" r="1.5" fill="var(--color-ink-mid)" />
        </g>
      ))}
    </svg>
  );
}

/** The road to the checkpoint: the truck's place on it is how far the installation should be. */
function CheckpointRoad({ progress, open }: { progress: number; open: boolean }) {
  return (
    <div aria-hidden className="relative h-11 overflow-hidden border-t border-line bg-well">
      <div className="untar-road absolute inset-x-0 bottom-1.5 h-0.5" />
      {/* The truck stops short of the barrier until it lifts. */}
      <div
        className={cn("absolute bottom-2 left-3 transition-[right] duration-1000 ease-in-out motion-reduce:transition-none", open ? "right-10" : "right-32")}
      >
        <div
          className="absolute bottom-0 w-14 -translate-x-(--truck) transition-[left] duration-1000 ease-linear motion-reduce:transition-none"
          style={{ left: `${progress * 100}%`, "--truck": open ? "0%" : `${progress * 100}%` } as React.CSSProperties}
        >
          <Truck className={cn("w-full", !open && progress < 1 && "untar-truck")} />
        </div>
      </div>
      <div className="absolute bottom-2 right-14 h-6 w-1.5 bg-ink-mid">
        <span className={cn("absolute -top-1 left-0 size-1.5 rounded-full", open ? "bg-untar" : "untar-lamp bg-red-500")} />
        <span
          className={cn(
            "untar-barrier absolute right-1/2 top-1 h-1.5 w-16 origin-right transition-transform duration-1000 motion-reduce:transition-none",
            open && "rotate-75"
          )}
        />
      </div>
    </div>
  );
}

/** Counts down to Season 2, UNTAR Control, on the home page. Takes itself down after launch (untar-control.ts). */
export function UntarCountdown() {
  const now = useNow();
  const dismissed = useStore(DISMISSED_STORE);
  const [closed, setClosed] = useState(false);
  const status = now === null ? null : launchStatus(now);
  if (dismissed || closed || status?.phase === "ended") return null;

  const dismiss = () => {
    setClosed(true);
    try {
      writeStore(DISMISSED_STORE, true);
    } catch {
      // Storage is full or blocked: it stays closed until the page is opened again.
    }
  };

  const phase = status?.phase ?? "installing";
  const due = phase === "due";
  const [hours, minutes, seconds] = status ? clockParts(status.remaining) : ["--", "--", "--"];
  const units = [
    { label: "hrs", value: hours },
    { label: "min", value: minutes },
    { label: "sec", value: seconds },
  ];

  return (
    <section aria-labelledby="untar-title" suppressHydrationWarning className="relative w-full border border-untar/40 bg-panel">
      {now === null && <script dangerouslySetInnerHTML={{ __html: HIDE_SCRIPT }} />}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-l-4 border-untar bg-linear-to-r from-untar/15 to-transparent p-4 sm:pr-14">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="text-3xs font-bold uppercase tracking-widest text-untar">Tarkov Season 2</p>
          <h2 id="untar-title" className="text-2xl font-black uppercase tracking-widest text-ink-title">
            UNTAR Control
          </h2>
          <p className="mt-1 text-sm text-ink-body">{COPY[phase].line}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-mid">
            {!due && (
              <span>{now === null ? "Servers due 14:00 to 16:00 UTC" : `Servers due ${localTime(BACK_FROM)} to ${localTime(BACK_BY)} your time`}</span>
            )}
            <a
              href="https://t.me/s/escapefromtarkovEN"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-untar underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Official updates <ArrowUpRight aria-hidden className="size-3" />
            </a>
          </p>
        </div>
        {due ? (
          <p className="text-3xl font-black uppercase tracking-widest text-untar">Move out!</p>
        ) : (
          <div role="timer" aria-label={COPY[phase].clock}>
            <div className="flex gap-1.5">
              {units.map((unit) => (
                <span key={unit.label} className="flex w-14 flex-col items-center border border-line-2 bg-well py-1.5">
                  <span className="text-2xl font-black leading-none tabular-nums text-ink-title">{unit.value}</span>
                  <span className="mt-1 text-3xs uppercase tracking-widest text-ink-muted">{unit.label}</span>
                </span>
              ))}
            </div>
            <p className="mt-1.5 text-center text-2xs text-ink-mid">{COPY[phase].clock}</p>
          </div>
        )}
      </div>
      <button
        type="button"
        title="Dismiss"
        onClick={dismiss}
        className="absolute right-1 top-1 grid size-9 place-items-center text-ink-muted hover:text-ink-strong focus-visible:outline-2 focus-visible:outline-accent"
      >
        <X className="size-4" aria-hidden />
        <span className="sr-only">Dismiss</span>
      </button>
      <CheckpointRoad progress={status?.progress ?? 0} open={due} />
    </section>
  );
}
