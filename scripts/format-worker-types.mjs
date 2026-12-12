import { readFileSync, writeFileSync } from "node:fs";

// Wrangler includes upstream documentation in the generated declarations.
const file = new URL("../worker-configuration.d.ts", import.meta.url);
const types = readFileSync(file, "utf8");
const formatted = types.replace(/^\s*(?:\/\*\*|\/\/|\*).*$/gm, (line) => line.replaceAll("\u2014", "-"));
if (formatted !== types) writeFileSync(file, formatted);
