import { sql } from "kysely";
import { createDb } from "../../lib/db/client.ts";

export const db = createDb();

// Empties every table, so each test starts from a clean database.
export async function resetDatabase(): Promise<void> {
  await sql`
    truncate table costs, deliveries, descriptions, messages, requests, projects, sessions, users
    restart identity cascade
  `.execute(db);
}
