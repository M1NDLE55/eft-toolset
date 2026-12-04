// The stamp on tarkov.dev copies that passed the adapter's shape checks: a hash of the file that
// holds them (src/app/lib/api/tarkov-validate.ts). The snapshot build records it on each copy it
// checked, and vite.config.ts builds it into the Worker, so the adapter skips the checks only for
// copies checked by the very same code. See src/app/lib/api/validation-stamp.ts.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Run from the repository root, as the build is (like build-tarkov-snapshot.mjs's default output).
const CHECKS = join(process.cwd(), "src", "app", "lib", "api", "tarkov-validate.ts");

/** @returns {Promise<string>} */
export async function validationStamp() {
  return createHash("sha256").update(await readFile(CHECKS)).digest("hex").slice(0, 16);
}
