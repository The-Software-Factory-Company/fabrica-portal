// Provider-neutral interface of the analyst (ADR-086). Only the adapters in
// lib/analyst/providers/ know which model provider answers; the rest of the portal sees
// these types. A provider never touches the database: it reads a context and returns
// text, which the portal decides what to do with (ADR-085).
import type { DescriptionStatus, MessageAuthor, RequestKind } from "../db/schema.ts";

export interface ConversationMessage {
  author: MessageAuthor;
  content: string;
}

/** Everything the analyst receives: the request and its conversation, nothing else (C7). */
export interface AnalystContext {
  kind: RequestKind;
  title: string;
  body: string;
  messages: ConversationMessage[];
  /** Earlier proposals of this request and what the owner did with them. */
  descriptions: (ProposedDescription & { status: DescriptionStatus })[];
}

export interface ProposedDescription {
  /** What will be done. */
  scope: string;
  /** What is left out. */
  outOfScope: string;
  /** How it is accepted. */
  acceptanceCriteria: string;
}

/** One turn of the analyst: a reply (usually a question) or a proposed description. */
export type AnalystTurn =
  { kind: "reply"; text: string } | { kind: "proposal"; text: string; description: ProposedDescription };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export interface AnalystProvider {
  /** Model name, as written in the cost records and in the price table. */
  readonly model: string;
  /** Input tokens of the next call, counted before making it (ADR-089). */
  countInputTokens(context: AnalystContext): Promise<number>;
  respond(context: AnalystContext): Promise<{ turn: AnalystTurn; usage: Usage }>;
}
