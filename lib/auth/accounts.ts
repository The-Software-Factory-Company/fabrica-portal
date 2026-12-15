// Accounts and sessions in PostgreSQL (ADR-052). Framework-free, so the tests and the
// command-line scripts can use it; the Next.js parts live in lib/auth/session.ts.
import { createHash, randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { getDummyHash, hashPassword, verifyPassword } from "./password.ts";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;

export type SessionUser = { id: string; email: string };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

// Creates the account, or replaces its password if it already exists.
export async function upsertUser(db: Kysely<Database>, email: string, password: string): Promise<SessionUser> {
  const passwordHash = await hashPassword(password);
  return db
    .insertInto("users")
    .values({ email: normalizeEmail(email), password_hash: passwordHash })
    .onConflict((conflict) => conflict.column("email").doUpdateSet({ password_hash: passwordHash }))
    .returning(["id", "email"])
    .executeTakeFirstOrThrow();
}

// Returns the user only if the password matches. Unknown emails take the same path
// (a hash comparison against a dummy hash) and get the same answer: null.
export async function authenticate(db: Kysely<Database>, email: string, password: string): Promise<SessionUser | null> {
  const user = await db
    .selectFrom("users")
    .select(["id", "email", "password_hash"])
    .where("email", "=", normalizeEmail(email))
    .executeTakeFirst();
  const valid = await verifyPassword(password, user?.password_hash ?? (await getDummyHash()));
  return user && valid ? { id: user.id, email: user.email } : null;
}

// Returns the token for the cookie. Only its hash is stored.
export async function createSession(
  db: Kysely<Database>,
  userId: string,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db
    .insertInto("sessions")
    .values({ user_id: userId, token_hash: hashToken(token), expires_at: expiresAt })
    .execute();
  return { token, expiresAt };
}

export async function findSessionUser(db: Kysely<Database>, token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length > 128) return null;
  const row = await db
    .selectFrom("sessions")
    .innerJoin("users", "users.id", "sessions.user_id")
    .select(["users.id", "users.email"])
    .where("sessions.token_hash", "=", hashToken(token))
    .where("sessions.expires_at", ">", new Date())
    .executeTakeFirst();
  return row ?? null;
}

export async function deleteSession(db: Kysely<Database>, token: string): Promise<void> {
  await db.deleteFrom("sessions").where("token_hash", "=", hashToken(token)).execute();
}

export async function deleteExpiredSessions(db: Kysely<Database>): Promise<void> {
  await db.deleteFrom("sessions").where("expires_at", "<=", new Date()).execute();
}
