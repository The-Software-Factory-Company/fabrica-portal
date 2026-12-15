// Brings the test database to the latest migration before any test runs.
import { createDb } from "../../lib/db/client.ts";
import { migrateToLatest } from "../../lib/db/migrate.ts";

export default async function setup(): Promise<void> {
  if (process.env.PGDATABASE !== "fabrica_portal_test") {
    throw new Error("Tests must run against fabrica_portal_test: use npm test");
  }
  const db = createDb();
  try {
    const { error } = await migrateToLatest(db);
    if (error) throw error;
  } finally {
    await db.destroy();
  }
}
