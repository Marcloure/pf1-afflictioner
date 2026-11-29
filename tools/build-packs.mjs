/**
 * Compile packs-src/<pack>/**.json into Foundry LevelDB compendia at packs/<pack>.
 *
 * Usage: node tools/build-packs.mjs
 */

import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "packs-src");
const DEST = path.join(ROOT, "packs");

for (const entry of readdirSync(SRC, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const dest = path.join(DEST, entry.name);
  rmSync(dest, { recursive: true, force: true });
  await compilePack(path.join(SRC, entry.name), dest, { recursive: true });
  console.log(`Built ${path.relative(ROOT, dest)}`);
}
