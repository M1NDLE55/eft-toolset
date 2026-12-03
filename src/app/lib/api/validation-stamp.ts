/**
 * Whether a copy carries this build's validation stamp: it passed the shape checks in
 * tarkov-validate.ts, exactly as they are in this build, when it entered (the snapshot build, or the
 * refresher's tarkov.dev request), so it needn't be checked again. vite.config.ts sets the stamp from
 * scripts/validation-stamp.mjs; without one (development, tests) every copy is checked.
 */
export function hasValidationStamp(stamp: unknown): boolean {
  const current = import.meta.env.EFT_VALIDATION_STAMP;
  return typeof current === "string" && current !== "" && stamp === current;
}

/** The stamp to record on a copy that just passed the checks, if this build has one. */
export function validationStampOf(): string | undefined {
  return import.meta.env.EFT_VALIDATION_STAMP || undefined;
}
