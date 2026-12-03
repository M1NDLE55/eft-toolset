/** An error caused by the caller's input. Its message is safe to show to the caller. */
export class InputError extends Error {
  /** Structured help for a caller that reads the error's JSON, such as the ways to reach a slot. */
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "InputError";
    if (details) this.details = details;
  }
}
