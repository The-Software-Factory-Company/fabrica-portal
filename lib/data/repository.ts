// Queries and validation for projects and requests. Framework-free and without session
// checks, so it can be tested directly; the app reaches it only through lib/data/portal.ts.
import type { Kysely } from "kysely";
import {
  type Database,
  PROJECT_REQUEST_KINDS,
  type Project,
  REQUEST_KINDS,
  type Request,
  type RequestKind,
} from "../db/schema.ts";

export const LIMITS = { name: 120, title: 200, text: 10_000 } as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === "string" && (REQUEST_KINDS as readonly string[]).includes(value);
}

export type ProjectInput = { name: string; description: string };
export type NewProjectInput = { name: string; body: string };
export type RequestInput = { projectId: string; kind: RequestKind; title: string; body: string };

// Error messages are shown to the user, so they are in Spanish (ADR-050).
/** The form that creates a project together with its "new project" request (ADR-075). */
export function validateNewProject(raw: { name: unknown; body: unknown }): ValidationResult<NewProjectInput> {
  const name = String(raw.name ?? "").trim();
  const body = String(raw.body ?? "").trim();
  const errors: Record<string, string> = {};
  if (!name) errors.name = "Escribe un nombre.";
  else if (name.length > LIMITS.name) errors.name = `Máximo ${LIMITS.name} caracteres.`;
  if (body.length > LIMITS.text) errors.body = `Máximo ${LIMITS.text} caracteres.`;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { name, body } };
}

/** A request inside an existing project: a change or a bug, never a new project (ADR-075). */
export function validateRequest(raw: {
  projectId: unknown;
  kind: unknown;
  title: unknown;
  body: unknown;
}): ValidationResult<RequestInput> {
  const projectId = String(raw.projectId ?? "");
  const title = String(raw.title ?? "").trim();
  const body = String(raw.body ?? "").trim();
  const errors: Record<string, string> = {};
  if (!isUuid(projectId)) errors.projectId = "Proyecto no válido.";
  if (!isRequestKind(raw.kind)) errors.kind = "Elige el tipo de petición.";
  else if (!(PROJECT_REQUEST_KINDS as readonly string[]).includes(raw.kind))
    errors.kind = "Un proyecto nuevo se pide desde la página de proyectos.";
  if (!title) errors.title = "Escribe un título.";
  else if (title.length > LIMITS.title) errors.title = `Máximo ${LIMITS.title} caracteres.`;
  if (body.length > LIMITS.text) errors.body = `Máximo ${LIMITS.text} caracteres.`;
  if (Object.keys(errors).length || !isRequestKind(raw.kind)) return { ok: false, errors };
  return { ok: true, value: { projectId, kind: raw.kind, title, body } };
}

export async function insertProject(db: Kysely<Database>, input: ProjectInput): Promise<Project> {
  return db
    .insertInto("projects")
    .values({ name: input.name, description: input.description })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Creates the project and its "new project" request in one transaction (ADR-075). */
export async function insertNewProject(
  db: Kysely<Database>,
  input: NewProjectInput,
): Promise<{ project: Project; request: Request }> {
  return db.transaction().execute(async (trx) => {
    const project = await insertProject(trx, { name: input.name, description: "" });
    const request = await insertRequest(trx, {
      projectId: project.id,
      kind: "new_project",
      title: input.name,
      body: input.body,
    });
    return { project, request };
  });
}

export async function selectProjects(db: Kysely<Database>): Promise<Project[]> {
  return db.selectFrom("projects").selectAll().orderBy("created_at", "desc").execute();
}

export async function selectProject(db: Kysely<Database>, id: string): Promise<Project | undefined> {
  if (!isUuid(id)) return undefined;
  return db.selectFrom("projects").selectAll().where("id", "=", id).executeTakeFirst();
}

export async function insertRequest(db: Kysely<Database>, input: RequestInput): Promise<Request> {
  return db
    .insertInto("requests")
    .values({ project_id: input.projectId, kind: input.kind, title: input.title, body: input.body })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function selectRequestsByProject(db: Kysely<Database>, projectId: string): Promise<Request[]> {
  if (!isUuid(projectId)) return [];
  return db
    .selectFrom("requests")
    .selectAll()
    .where("project_id", "=", projectId)
    .orderBy("created_at", "desc")
    .execute();
}

export async function selectRequest(db: Kysely<Database>, id: string) {
  if (!isUuid(id)) return undefined;
  const request = await db
    .selectFrom("requests")
    .innerJoin("projects", "projects.id", "requests.project_id")
    .selectAll("requests")
    .select("projects.name as project_name")
    .where("requests.id", "=", id)
    .executeTakeFirst();
  if (!request) return undefined;
  const [messages, descriptions, deliveries, cost] = await Promise.all([
    db.selectFrom("messages").selectAll().where("request_id", "=", id).orderBy("created_at").orderBy("id").execute(),
    db.selectFrom("descriptions").selectAll().where("request_id", "=", id).orderBy("created_at").execute(),
    db.selectFrom("deliveries").selectAll().where("request_id", "=", id).orderBy("created_at").execute(),
    db
      .selectFrom("costs")
      .select((eb) => eb.fn.coalesce(eb.fn.sum<string>("cost_usd"), eb.val("0")).as("total_usd"))
      .where("request_id", "=", id)
      .executeTakeFirstOrThrow(),
  ]);
  return { ...request, messages, descriptions, deliveries, totalCostUsd: cost.total_usd };
}

/** Conversations paused at their spending cap, for the owner to review (ADR-089). */
export async function selectPausedRequests(db: Kysely<Database>) {
  return db
    .selectFrom("requests")
    .innerJoin("projects", "projects.id", "requests.project_id")
    .select(["requests.id", "requests.title", "requests.analysis_paused_at", "projects.name as project_name"])
    .where("requests.analysis_paused_at", "is not", null)
    .orderBy("requests.analysis_paused_at")
    .execute();
}
