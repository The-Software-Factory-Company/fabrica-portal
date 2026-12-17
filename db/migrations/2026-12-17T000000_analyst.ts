// The analyst (M3): the owner's comments in the conversation (ADR-091), the pause when a
// conversation reaches its spending cap (ADR-089) and the cost of each call in enough detail
// to add it up against that cap.
import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  // The owner's comment when returning a description is a message of the conversation,
  // visible to the client and to the analyst (ADR-091).
  await sql`alter table messages drop constraint messages_author_check`.execute(db);
  await sql`
    alter table messages add constraint messages_author_check
      check (author in ('client', 'analyst', 'owner'))
  `.execute(db);

  // Set when the next call would go over the conversation's cap; cleared when a call fits.
  await sql`alter table requests add column analysis_paused_at timestamptz`.execute(db);

  // At most one description waiting for the owner per request.
  await sql`
    create unique index descriptions_one_draft_idx on descriptions (request_id) where status = 'draft'
  `.execute(db);

  // Calls cost fractions of a cent: four decimals would round them away before adding
  // them up against the cap. Cached tokens are priced differently, so they are kept apart.
  await sql`alter table costs alter column cost_usd type numeric(12, 6)`.execute(db);
  await sql`
    alter table costs
      add column cache_read_input_tokens integer not null default 0 check (cache_read_input_tokens >= 0),
      add column cache_creation_input_tokens integer not null default 0 check (cache_creation_input_tokens >= 0)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table costs drop column cache_creation_input_tokens, drop column cache_read_input_tokens
  `.execute(db);
  await sql`alter table costs alter column cost_usd type numeric(10, 4)`.execute(db);
  await sql`drop index if exists descriptions_one_draft_idx`.execute(db);
  await sql`alter table requests drop column analysis_paused_at`.execute(db);
  await sql`delete from messages where author = 'owner'`.execute(db);
  await sql`alter table messages drop constraint messages_author_check`.execute(db);
  await sql`
    alter table messages add constraint messages_author_check check (author in ('client', 'analyst'))
  `.execute(db);
}
