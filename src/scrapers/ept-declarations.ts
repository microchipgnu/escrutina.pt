/**
 * CLI: ingest one titular's declarations from EpT.
 * Usage: bun run src/scrapers/ept-declarations.ts <holderId>
 */

import { ingestHolder } from "@/sources/ept/ingest";

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error("Usage: bun run src/scrapers/ept-declarations.ts <holderId>");
    process.exit(2);
  }
  const holderId = parseInt(arg, 10);
  if (Number.isNaN(holderId)) {
    console.error(`Invalid holderId: ${arg}`);
    process.exit(2);
  }

  const result = await ingestHolder(holderId);
  const kb = (result.sizeBytes / 1024).toFixed(1);
  console.log(
    `✓ ${result.path}  (${kb} KB, ${result.declarations} decls, nif=${result.nifPresent ? "present" : "none"}, opposed=${result.oppositionCount})`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
