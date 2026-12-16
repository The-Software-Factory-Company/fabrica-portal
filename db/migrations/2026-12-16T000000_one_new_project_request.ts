// A project has at most one "new project" request: the one created with it (ADR-075).
import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create unique index requests_one_new_project_idx on requests (project_id) where kind = 'new_project'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists requests_one_new_project_idx`.execute(db);
}
