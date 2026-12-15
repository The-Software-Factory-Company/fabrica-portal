// Database connection. node-postgres reads the connection from the libpq PG* variables,
// which scripts/db/with-env.sh sets from the Keychain (ADR-055). No password in files.
import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { Database } from "./schema.ts";

export function createDb(): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ max: 5 }) }),
  });
}

// One pool per server process; reused across hot reloads in development.
const globalForDb = globalThis as typeof globalThis & { portalDb?: Kysely<Database> };

export function getDb(): Kysely<Database> {
  globalForDb.portalDb ??= createDb();
  return globalForDb.portalDb;
}
