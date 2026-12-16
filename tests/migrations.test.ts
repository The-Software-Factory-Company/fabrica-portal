import { sql } from "kysely";
import { NO_MIGRATIONS } from "kysely/migration";
import { afterAll, describe, expect, it } from "vitest";
import { createMigrator } from "../lib/db/migrate.ts";
import { db } from "./helpers/db.ts";

afterAll(() => db.destroy());

const TABLES = ["costs", "deliveries", "descriptions", "messages", "projects", "requests", "sessions", "users"];

async function publicTables(): Promise<string[]> {
  const { rows } = await sql<{ table_name: string }>`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_name not like 'kysely_%'
    order by table_name
  `.execute(db);
  return rows.map((row) => row.table_name);
}

describe("migrations (ADR-051)", () => {
  it("can be undone and applied again", async () => {
    const migrator = createMigrator(db);
    expect(await publicTables()).toEqual(TABLES);

    const down = await migrator.migrateTo(NO_MIGRATIONS);
    expect(down.error).toBeUndefined();
    expect(await publicTables()).toEqual([]);

    const up = await migrator.migrateToLatest();
    expect(up.error).toBeUndefined();
    expect(await publicTables()).toEqual(TABLES);
  });

  it("runs on PostgreSQL 18", async () => {
    const { rows } = await sql<{ server_version_num: string }>`show server_version_num`.execute(db);
    expect(Number(rows[0].server_version_num)).toBeGreaterThanOrEqual(180000);
  });
});
