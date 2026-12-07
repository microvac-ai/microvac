// MON-1315: one-off data fix, run once after the `setScope` default fix
// deploys, to rename the scopes and bindings already saved with a lowercase
// `envKey`. See server/src/microvac/secret-requests/migrate-scope-env-keys.ts
// for the renaming logic and server/src/microvac/secret-requests/migrate-scope-env-keys.db.test.ts
// for its coverage. Usage: `pnpm run secrets:migrate-scope-env-keys -- --apply`.
import { createDb } from "@paperclipai/db";
import { migrateSecretScopeEnvKeys } from "../server/src/microvac/secret-requests/migrate-scope-env-keys.js";

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const apply = process.argv.includes("--apply");
  const db = createDb(dbUrl);
  const { renames } = await migrateSecretScopeEnvKeys(db, { apply });

  for (const rename of renames) {
    console.log(`scope ${rename.secretId}: envKey "${rename.from}" -> "${rename.to}" (${rename.bindings} binding(s))`);
  }

  if (!apply) {
    console.log(`Dry run: ${renames.length} scope(s) would be renamed`);
    console.log("Re-run with --apply to persist changes");
    process.exit(0);
  }

  console.log(`Renamed ${renames.length} scope(s)`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
