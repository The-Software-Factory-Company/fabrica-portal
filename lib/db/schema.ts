// Database types for Kysely, written by hand to match db/migrations (ADR-051).
// Any mismatch is caught by the tests, which run against a real PostgreSQL 18.
import type { ColumnType, Generated, Insertable, Selectable } from "kysely";

type CreatedAt = ColumnType<Date, never, never>;
// numeric is returned by node-postgres as a string to avoid losing precision.
type Numeric = ColumnType<string, string | number, string | number>;

export const REQUEST_KINDS = ["new_project", "change", "bug"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
/** Kinds that can be requested inside an existing project; a new project is requested with it (ADR-075). */
export const PROJECT_REQUEST_KINDS = ["change", "bug"] as const satisfies readonly RequestKind[];

export const REQUEST_STATUSES = [
  "submitted",
  "in_analysis",
  "awaiting_approval",
  "approved",
  "building",
  "in_review",
  "accepted",
  "returned",
  "cancelled",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export interface UsersTable {
  id: Generated<string>;
  email: string;
  password_hash: string;
  created_at: CreatedAt;
}

export interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  token_hash: Buffer;
  created_at: CreatedAt;
  expires_at: Date;
}

export interface ProjectsTable {
  id: Generated<string>;
  name: string;
  description: Generated<string>;
  created_at: CreatedAt;
}

export interface RequestsTable {
  id: Generated<string>;
  project_id: string;
  kind: RequestKind;
  title: string;
  body: Generated<string>;
  status: Generated<RequestStatus>;
  /** Set when the next call to the analyst would go over the conversation's cap (ADR-089). */
  analysis_paused_at: Generated<Date | null>;
  created_at: CreatedAt;
}

export const MESSAGE_AUTHORS = ["client", "analyst", "owner"] as const;
/** The owner writes in the conversation only when returning a description (ADR-091). */
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number];

export interface MessagesTable {
  id: Generated<string>;
  request_id: string;
  author: MessageAuthor;
  content: string;
  created_at: CreatedAt;
}

export type DescriptionStatus = "draft" | "approved" | "returned";

export interface DescriptionsTable {
  id: Generated<string>;
  request_id: string;
  scope: string;
  out_of_scope: string;
  acceptance_criteria: string;
  status: Generated<DescriptionStatus>;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  created_at: CreatedAt;
}

export interface DeliveriesTable {
  id: Generated<string>;
  request_id: string;
  description_id: string;
  pull_request_url: string | null;
  preview_url: string | null;
  status: Generated<"building" | "in_review" | "accepted" | "returned" | "failed">;
  review_comments: string | null;
  product_reviewed_at: Date | null;
  code_reviewed_at: Date | null;
  created_at: CreatedAt;
}

export interface CostsTable {
  id: Generated<string>;
  request_id: string;
  agent: "analyst" | "builder";
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: Generated<number>;
  cache_creation_input_tokens: Generated<number>;
  cost_usd: Numeric;
  created_at: CreatedAt;
}

export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
  projects: ProjectsTable;
  requests: RequestsTable;
  messages: MessagesTable;
  descriptions: DescriptionsTable;
  deliveries: DeliveriesTable;
  costs: CostsTable;
}

export type Project = Selectable<ProjectsTable>;
export type Request = Selectable<RequestsTable>;
export type NewRequest = Insertable<RequestsTable>;
export type Message = Selectable<MessagesTable>;
export type Description = Selectable<DescriptionsTable>;
