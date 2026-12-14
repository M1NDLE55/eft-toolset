"use client";

import { useEffect, useRef, type ComponentProps } from "react";

const PHONE_QUERY = "(max-width: 639.98px)";

/**
 * A <details> that renders open (and stays open from sm up) but closes once on a phone after it
 * mounts, where its content would push what's below it far down the screen. It's uncontrolled, so
 * the visitor can open it again.
 */
export function PhoneClosedDetails(props: Omit<ComponentProps<"details">, "open">) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && window.matchMedia?.(PHONE_QUERY).matches) ref.current.open = false;
  }, []);
  return <details ref={ref} open {...props} />;
}
