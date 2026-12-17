// The conversation between the client and the analyst, and the owner's decision on the
// description (M3). Framework-free and without session checks, like repository.ts: the
// server actions check the session and then call these functions.
//
// What the analyst returns is only text. These functions decide what it can change
// (ADR-085): it can add its message and, at most, leave a description as a draft waiting
// for the owner. Only approveDescription and returnDescription, called by the owner,
// review a description.
import { type Kysely, sql } from "kysely";
import { isUuid, LIMITS } from "../data/repository.ts";
import type { Database, RequestStatus } from "../db/schema.ts";
import type { AnalystConfig } from "./config.ts";
import { callCost, pricesFor, worstCaseCost } from "./cost.ts";
import type { AnalystContext, AnalystProvider, AnalystTurn } from "./types.ts";

// Messages are shown to the user, so they are in Spanish (ADR-050).
export type TurnOutcome =
  | { ok: true; outcome: "replied" | "proposed" }
  | { ok: false; outcome: "paused" | "failed" | "rejected"; error: string };

const CONVERSATION_OPEN: readonly RequestStatus[] = ["submitted", "in_analysis"];

const ERRORS = {
  empty: "Escribe un mensaje.",
  tooLong: `Máximo ${LIMITS.text} caracteres.`,
  closed: "La conversación está cerrada: la descripción espera la decisión del propietario.",
  notFound: "La petición no existe.",
  notWaiting: "No hay ninguna descripción esperando tu decisión.",
  commentRequired: "Para devolver la descripción, escribe un comentario.",
  nothingPending: "El analista ya ha respondido.",
  paused:
    "La conversación está en pausa: la siguiente respuesta del analista superaría el tope de gasto de esta conversación. El propietario lo revisará.",
  failed: "El analista no ha podido responder. Inténtalo de nuevo en un momento.",
} as const;

export const CONVERSATION_ERRORS = ERRORS;

function validateText(raw: unknown, emptyError: string): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, error: emptyError };
  if (text.length > LIMITS.text) return { ok: false, error: ERRORS.tooLong };
  return { ok: true, text };
}

/**
 * Runs fn holding a lock on the request, so two submissions of the same conversation
 * never call the analyst at once and the cap is checked against everything already spent.
 */
async function withRequestLock<T>(
  db: Kysely<Database>,
  requestId: string,
  fn: (conn: Kysely<Database>) => Promise<T>,
): Promise<T> {
  return db.connection().execute(async (conn) => {
    await sql`select pg_advisory_lock(hashtextextended(${requestId}::text, 0))`.execute(conn);
    try {
      return await fn(conn);
    } finally {
      await sql`select pg_advisory_unlock(hashtextextended(${requestId}::text, 0))`.execute(conn);
    }
  });
}

async function loadContext(db: Kysely<Database>, requestId: string): Promise<AnalystContext | undefined> {
  const request = await db
    .selectFrom("requests")
    .select(["kind", "title", "body"])
    .where("id", "=", requestId)
    .executeTakeFirst();
  if (!request) return undefined;
  const [messages, descriptions] = await Promise.all([
    db
      .selectFrom("messages")
      .select(["author", "content"])
      .where("request_id", "=", requestId)
      .orderBy("created_at")
      .orderBy("id")
      .execute(),
    db
      .selectFrom("descriptions")
      .select(["scope", "out_of_scope", "acceptance_criteria", "status"])
      .where("request_id", "=", requestId)
      .orderBy("created_at")
      .execute(),
  ]);
  return {
    kind: request.kind,
    title: request.title,
    body: request.body,
    messages,
    descriptions: descriptions.map((description) => ({
      scope: description.scope,
      outOfScope: description.out_of_scope,
      acceptanceCriteria: description.acceptance_criteria,
      status: description.status,
    })),
  };
}

export async function spentOnAnalyst(db: Kysely<Database>, requestId: string): Promise<number> {
  const row = await db
    .selectFrom("costs")
    .select((eb) => eb.fn.coalesce(eb.fn.sum<string>("cost_usd"), eb.val("0")).as("total"))
    .where("request_id", "=", requestId)
    .where("agent", "=", "analyst")
    .executeTakeFirstOrThrow();
  return Number(row.total);
}

/** Keeps what the model returned within the limits of the portal; never more than text. */
function sanitize(turn: AnalystTurn): AnalystTurn {
  const clip = (text: unknown) =>
    String(text ?? "")
      .trim()
      .slice(0, LIMITS.text);
  const text = clip(turn.text) || "(El analista no ha escrito nada.)";
  if (turn.kind !== "proposal") return { kind: "reply", text };
  const description = {
    scope: clip(turn.description?.scope),
    outOfScope: clip(turn.description?.outOfScope),
    acceptanceCriteria: clip(turn.description?.acceptanceCriteria),
  };
  // An incomplete proposal is not a proposal: it stays as a message of the conversation.
  if (!description.scope || !description.outOfScope || !description.acceptanceCriteria) return { kind: "reply", text };
  return { kind: "proposal", text, description };
}

/** One turn of the analyst: checks the cap, calls the provider and records the result. */
async function runAnalystTurn(
  conn: Kysely<Database>,
  provider: AnalystProvider,
  config: AnalystConfig,
  requestId: string,
): Promise<TurnOutcome> {
  const context = await loadContext(conn, requestId);
  if (!context) return { ok: false, outcome: "rejected", error: ERRORS.notFound };
  const prices = pricesFor(config.prices, provider.model);

  // ADR-089: never call if the worst case of this call could go over the cap.
  const spent = await spentOnAnalyst(conn, requestId);
  const inputTokens = await provider.countInputTokens(context);
  if (spent + worstCaseCost(inputTokens, config.maxOutputTokens, prices) > config.conversationCapUsd) {
    await conn.updateTable("requests").set({ analysis_paused_at: new Date() }).where("id", "=", requestId).execute();
    return { ok: false, outcome: "paused", error: ERRORS.paused };
  }

  let response: Awaited<ReturnType<AnalystProvider["respond"]>>;
  try {
    response = await provider.respond(context);
  } catch (error) {
    console.error("analyst call failed", error);
    return { ok: false, outcome: "failed", error: ERRORS.failed };
  }

  // The cost is recorded first and on its own: the call has been paid whatever happens next.
  // Rounded up to the column's precision, so the sum never falls below what was spent.
  const cost = Math.ceil(callCost(response.usage, prices) * 1_000_000) / 1_000_000;
  await conn
    .insertInto("costs")
    .values({
      request_id: requestId,
      agent: "analyst",
      model: provider.model,
      input_tokens: response.usage.inputTokens,
      output_tokens: response.usage.outputTokens,
      cache_read_input_tokens: response.usage.cacheReadInputTokens,
      cache_creation_input_tokens: response.usage.cacheCreationInputTokens,
      cost_usd: cost.toFixed(6),
    })
    .execute();

  const turn = sanitize(response.turn);
  await conn.transaction().execute(async (trx) => {
    await trx.insertInto("messages").values({ request_id: requestId, author: "analyst", content: turn.text }).execute();
    if (turn.kind === "proposal") {
      await trx
        .insertInto("descriptions")
        .values({
          request_id: requestId,
          scope: turn.description.scope,
          out_of_scope: turn.description.outOfScope,
          acceptance_criteria: turn.description.acceptanceCriteria,
        })
        .execute();
    }
    await trx
      .updateTable("requests")
      .set({ status: turn.kind === "proposal" ? "awaiting_approval" : "in_analysis", analysis_paused_at: null })
      .where("id", "=", requestId)
      .execute();
  });
  return { ok: true, outcome: turn.kind === "proposal" ? "proposed" : "replied" };
}

async function requestStatus(conn: Kysely<Database>, requestId: string): Promise<RequestStatus | undefined> {
  if (!isUuid(requestId)) return undefined;
  const row = await conn.selectFrom("requests").select("status").where("id", "=", requestId).executeTakeFirst();
  return row?.status;
}

/** The client writes in the conversation; the analyst answers in the same step. */
export async function sendClientMessage(
  db: Kysely<Database>,
  provider: AnalystProvider,
  config: AnalystConfig,
  requestId: string,
  rawContent: unknown,
): Promise<TurnOutcome> {
  const content = validateText(rawContent, ERRORS.empty);
  if (!content.ok) return { ok: false, outcome: "rejected", error: content.error };
  return withRequestLock(db, requestId, async (conn) => {
    const status = await requestStatus(conn, requestId);
    if (!status) return { ok: false, outcome: "rejected", error: ERRORS.notFound };
    if (!CONVERSATION_OPEN.includes(status)) return { ok: false, outcome: "rejected", error: ERRORS.closed };
    await conn.transaction().execute(async (trx) => {
      await trx
        .insertInto("messages")
        .values({ request_id: requestId, author: "client", content: content.text })
        .execute();
      await trx.updateTable("requests").set({ status: "in_analysis" }).where("id", "=", requestId).execute();
    });
    return runAnalystTurn(conn, provider, config, requestId);
  });
}

/** Asks the analyst again when it has not answered the last message (an error or a pause). */
export async function retryAnalyst(
  db: Kysely<Database>,
  provider: AnalystProvider,
  config: AnalystConfig,
  requestId: string,
): Promise<TurnOutcome> {
  return withRequestLock(db, requestId, async (conn) => {
    const status = await requestStatus(conn, requestId);
    if (!status) return { ok: false, outcome: "rejected", error: ERRORS.notFound };
    if (status !== "in_analysis") return { ok: false, outcome: "rejected", error: ERRORS.closed };
    const last = await conn
      .selectFrom("messages")
      .select("author")
      .where("request_id", "=", requestId)
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .executeTakeFirst();
    if (!last || last.author === "analyst") return { ok: false, outcome: "rejected", error: ERRORS.nothingPending };
    return runAnalystTurn(conn, provider, config, requestId);
  });
}

type Decision = { ok: true } | { ok: false; error: string };

/** Locks the request and checks that this description is the draft waiting for the owner. */
async function pendingDraft(conn: Kysely<Database>, requestId: string, descriptionId: string): Promise<Decision> {
  const status = await requestStatus(conn, requestId);
  if (!status) return { ok: false, error: ERRORS.notFound };
  if (!isUuid(descriptionId)) return { ok: false, error: ERRORS.notWaiting };
  const draft = await conn
    .selectFrom("descriptions")
    .select("id")
    .where("id", "=", descriptionId)
    .where("request_id", "=", requestId)
    .where("status", "=", "draft")
    .executeTakeFirst();
  if (status !== "awaiting_approval" || !draft) return { ok: false, error: ERRORS.notWaiting };
  return { ok: true };
}

/** The owner approves the description: the request is ready for the builder (M4). */
export async function approveDescription(
  db: Kysely<Database>,
  requestId: string,
  descriptionId: string,
  ownerId: string,
): Promise<Decision> {
  return withRequestLock(db, requestId, async (conn) => {
    const pending = await pendingDraft(conn, requestId, descriptionId);
    if (!pending.ok) return pending;
    await conn.transaction().execute(async (trx) => {
      await trx
        .updateTable("descriptions")
        .set({ status: "approved", reviewed_by: ownerId, reviewed_at: new Date() })
        .where("id", "=", descriptionId)
        .execute();
      await trx.updateTable("requests").set({ status: "approved" }).where("id", "=", requestId).execute();
    });
    return { ok: true };
  });
}

/**
 * The owner returns the description with a comment, which stays in the conversation
 * (ADR-091). The analyst then continues, taking the comment into account.
 */
export async function returnDescription(
  db: Kysely<Database>,
  provider: AnalystProvider,
  config: AnalystConfig,
  requestId: string,
  descriptionId: string,
  ownerId: string,
  rawComment: unknown,
): Promise<Decision & { turn?: TurnOutcome }> {
  const comment = validateText(rawComment, ERRORS.commentRequired);
  if (!comment.ok) return { ok: false, error: comment.error };
  return withRequestLock(db, requestId, async (conn) => {
    const pending = await pendingDraft(conn, requestId, descriptionId);
    if (!pending.ok) return pending;
    await conn.transaction().execute(async (trx) => {
      await trx
        .updateTable("descriptions")
        .set({ status: "returned", reviewed_by: ownerId, reviewed_at: new Date() })
        .where("id", "=", descriptionId)
        .execute();
      await trx
        .insertInto("messages")
        .values({ request_id: requestId, author: "owner", content: comment.text })
        .execute();
      await trx.updateTable("requests").set({ status: "in_analysis" }).where("id", "=", requestId).execute();
    });
    return { ok: true, turn: await runAnalystTurn(conn, provider, config, requestId) };
  });
}
