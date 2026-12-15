// Applies pending migrations to the database named in PGDATABASE.
// Usage: npm run db:migrate (development) or npm run db:migrate:test (test database).
import { createDb } from "../../lib/db/client.ts";
import { migrateToLatest } from "../../lib/db/migrate.ts";

const db = createDb();
try {
  const { error, results } = await migrateToLatest(db);
  for (const result of results ?? []) {
    const outcome = result.status === "Success" ? "aplicada" : "FALLO";
    console.log(`  ${outcome}  ${result.migrationName}`);
  }
  if (results?.length === 0) console.log(`  Sin migraciones pendientes en ${process.env.PGDATABASE}`);
  if (error) {
    console.error("Error al migrar:", error);
    process.exitCode = 1;
  }
} finally {
  await db.destroy();
}
