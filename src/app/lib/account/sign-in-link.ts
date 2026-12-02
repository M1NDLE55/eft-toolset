import type { NudgePlacement } from "@/app/lib/usage/catalog";

/**
 * The sign-in link a nudge uses: back to `returnPath` afterwards (the server checks it against its
 * allowlist), with the nudge's placement sealed into the sign-in state so `account.sign_in` can
 * name it. The `account` query the sign-in left on a page is never carried along.
 */
export function signInHref(placement: NudgePlacement, returnPath: string): string {
  const url = new URL(returnPath, "https://return.invalid");
  url.searchParams.delete("account");
  const params = new URLSearchParams({ return: `${url.pathname}${url.search}`, placement });
  return `/auth/sign-in?${params}`;
}

/** The current page as a return path: path and query, never the fragment. */
export function currentReturnPath(): string {
  return typeof window === "undefined" ? "/settings" : `${window.location.pathname}${window.location.search}`;
}
