/**
 * Why a reference was refused, for the server's log line. It says what kind of refusal it was and
 * how many names came back, never the reference itself.
 */
export interface InputRejection {
  /** Nothing matched, several matches were equally likely, or none of the matches can be bought. */
  reason: "not_found" | "ambiguous" | "not_buyable";
  /** How many names the error offers back: the candidates, the "Did you mean" suggestions, or what it lists to pick from. */
  offered: number;
}

/** Nothing has the name or id given, and the error suggests nothing. */
export const NOT_FOUND: InputRejection = { reason: "not_found", offered: 0 };

/** The rejection of an error that refuses several names: the first's reason, and the names offered for each, added up. */
export function combinedRejection(rejections: readonly (InputRejection | undefined)[]): InputRejection | undefined {
  const refused = rejections.filter((rejection) => rejection !== undefined);
  if (!refused.length) return undefined;
  return { reason: refused[0].reason, offered: refused.reduce((total, rejection) => total + rejection.offered, 0) };
}

/** An error caused by the caller's input. Its message is safe to show to the caller. */
export class InputError extends Error {
  /** Structured help for a caller that reads the error's JSON, such as the ways to reach a slot. */
  readonly details?: Record<string, unknown>;
  /** Set when a reference was refused; logged in place of the reference (see runTool). */
  readonly rejection?: InputRejection;

  constructor(message: string, details?: Record<string, unknown>, rejection?: InputRejection) {
    super(message);
    this.name = "InputError";
    if (details) this.details = details;
    if (rejection) this.rejection = rejection;
  }
}
