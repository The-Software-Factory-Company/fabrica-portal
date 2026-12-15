// Initial schema of the portal (M1). Plain SQL so it can be reviewed as SQL (ADR-051).
// Identifiers use uuidv7(), built into PostgreSQL 18: time-ordered, so they sort by creation.
import { type Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  // Portal accounts. During the MVP only the owner's account exists (ADR-048).
  await sql`
    create table users (
      id uuid primary key default uuidv7(),
      email text not null,
      password_hash text not null,
      created_at timestamptz not null default now(),
      constraint users_email_lowercase check (email = lower(email))
    )
  `.execute(db);
  await sql`create unique index users_email_key on users (email)`.execute(db);

  // Sessions: the cookie carries a random token; only its SHA-256 hash is stored (ADR-052).
  await sql`
    create table sessions (
      id uuid primary key default uuidv7(),
      user_id uuid not null references users (id) on delete cascade,
      token_hash bytea not null unique,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null
    )
  `.execute(db);
  await sql`create index sessions_user_id_idx on sessions (user_id)`.execute(db);

  await sql`
    create table projects (
      id uuid primary key default uuidv7(),
      name text not null check (length(trim(name)) > 0),
      description text not null default '',
      created_at timestamptz not null default now()
    )
  `.execute(db);

  // A request is one of the three kinds of the MVP (ADR-026): new project, change or bug.
  // Its status follows the flow of PLAN_MVP.md; later tasks (M3-M5) move it forward.
  await sql`
    create table requests (
      id uuid primary key default uuidv7(),
      project_id uuid not null references projects (id) on delete restrict,
      kind text not null check (kind in ('new_project', 'change', 'bug')),
      title text not null check (length(trim(title)) > 0),
      body text not null default '',
      status text not null default 'submitted' check (status in (
        'submitted', 'in_analysis', 'awaiting_approval', 'approved',
        'building', 'in_review', 'accepted', 'returned', 'cancelled'
      )),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index requests_project_id_idx on requests (project_id)`.execute(db);

  // Conversation between the client and the analyst (M3).
  await sql`
    create table messages (
      id uuid primary key default uuidv7(),
      request_id uuid not null references requests (id) on delete cascade,
      author text not null check (author in ('client', 'analyst')),
      content text not null,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index messages_request_id_idx on messages (request_id, created_at)`.execute(db);

  // Description written by the analyst: what will be done, what is out of scope and how it is
  // accepted. The builder receives only an approved description (C6).
  await sql`
    create table descriptions (
      id uuid primary key default uuidv7(),
      request_id uuid not null references requests (id) on delete cascade,
      scope text not null,
      out_of_scope text not null,
      acceptance_criteria text not null,
      status text not null default 'draft' check (status in ('draft', 'approved', 'returned')),
      reviewed_by uuid references users (id),
      reviewed_at timestamptz,
      created_at timestamptz not null default now(),
      constraint descriptions_review_consistent check (
        (status = 'draft') = (reviewed_at is null and reviewed_by is null)
      )
    )
  `.execute(db);
  await sql`create index descriptions_request_id_idx on descriptions (request_id)`.execute(db);

  // Delivery: the builder's pull request and its test environment (M4-M5). Product review
  // first, then code review (ADR-036).
  await sql`
    create table deliveries (
      id uuid primary key default uuidv7(),
      request_id uuid not null references requests (id) on delete cascade,
      description_id uuid not null references descriptions (id),
      pull_request_url text,
      preview_url text,
      status text not null default 'building' check (status in (
        'building', 'in_review', 'accepted', 'returned', 'failed'
      )),
      review_comments text,
      product_reviewed_at timestamptz,
      code_reviewed_at timestamptz,
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index deliveries_request_id_idx on deliveries (request_id)`.execute(db);

  // Cost of every model call, so the cost per request can be shown (C8).
  await sql`
    create table costs (
      id uuid primary key default uuidv7(),
      request_id uuid not null references requests (id) on delete cascade,
      agent text not null check (agent in ('analyst', 'builder')),
      model text not null,
      input_tokens integer not null check (input_tokens >= 0),
      output_tokens integer not null check (output_tokens >= 0),
      cost_usd numeric(10, 4) not null check (cost_usd >= 0),
      created_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index costs_request_id_idx on costs (request_id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    "costs",
    "deliveries",
    "descriptions",
    "messages",
    "requests",
    "projects",
    "sessions",
    "users",
  ]) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
}
