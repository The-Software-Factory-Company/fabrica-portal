// Applies the migrations in db/migrations with Kysely's Migrator (ADR-051).
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Kysely } from "kysely";
import { FileMigrationProvider, type MigrationResultSet, Migrator } from "kysely/migration";
import type { Database } from "./schema.ts";

const MIGRATION_FOLDER = path.resolve(import.meta.dirname, "../../db/migrations");

export function createMigrator(db: Kysely<Database>): Migrator {
  return new Migrator({
    db,
    provider: new FileMigrationProvider({ fs, path, migrationFolder: MIGRATION_FOLDER }),
  });
}

export async function migrateToLatest(db: Kysely<Database>): Promise<MigrationResultSet> {
  return createMigrator(db).migrateToLatest();
}
