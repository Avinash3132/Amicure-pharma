/**
 * Brand & secret guard (V1-000 / DECISIONS D8, D10; ASVS 10.2.1).
 *
 * Fails when a retired brand name (`Mediharbor`, `MediHarbor`, `MedAlly`) or an obvious leaked
 * credential appears in shipped source, data or configuration.
 *
 * Why `docs/` is excluded: the decision records (`docs/DECISIONS.md`, the phase reports) have to
 * quote the retired names in order to *record* the rename, and the archived original scans under
 * `docs/source/original-pdfs/` must never be modified. Everything that can actually ship is
 * scanned. Dependency trees and build output are excluded because they are not ours to police.
 *
 * Implemented in Node rather than bash+grep so the gate runs identically on the ubuntu CI runner
 * and on a Windows dev box, where neither `bash` nor `grep` is guaranteed to exist.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const RETIRED_NAMES = /Mediharbor|MediHarbor|MedAlly/i;
const SECRET_PATTERNS = /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}/;

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "docs"]);
const SKIP_FILES = new Set(["package-lock.json"]);

// The guard has to spell out the banned strings in order to search for them, so it would always
// match itself. Only these two files are exempt; anything else under `scripts/` is still scanned.
const SELF = new Set(["scripts/check-brand.mjs", "scripts/check-brand.sh"]);

function listFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      listFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const root = process.cwd();
const brandHits = [];
const secretHits = [];

for (const file of listFiles(root)) {
  const relative = path.relative(root, file).split(path.sep).join("/");
  if (SKIP_FILES.has(path.basename(file)) || SELF.has(relative)) continue;

  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // unreadable or binary; nothing to police
  }

  if (RETIRED_NAMES.test(text)) brandHits.push(relative);
  if (SECRET_PATTERNS.test(text)) secretHits.push(relative);
}

console.log("Scanning for retired brand names outside allowed directories...");

if (brandHits.length > 0) {
  console.error("FAILURE: Retired brand names found outside allowed directories:");
  brandHits.forEach((file) => console.error(`  ${file}`));
  process.exit(1);
}

console.log("Scanning for leaked private keys and cloud credentials...");

if (secretHits.length > 0) {
  console.error("FAILURE: Possible leaked credential found:");
  secretHits.forEach((file) => console.error(`  ${file}`));
  process.exit(1);
}

console.log("SUCCESS: No retired brand names found outside allowed directories.");
