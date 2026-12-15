import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  authenticate,
  createSession,
  deleteSession,
  findSessionUser,
  hashToken,
  SESSION_TTL_MS,
  upsertUser,
} from "../lib/auth/accounts.ts";
import { db, resetDatabase } from "./helpers/db.ts";

const EMAIL = "owner@example.com";
const PASSWORD = "correct horse battery staple";

beforeEach(resetDatabase);
afterAll(() => db.destroy());

describe("accounts (ADR-048, ADR-052)", () => {
  it("stores only a hash of the password", async () => {
    await upsertUser(db, EMAIL, PASSWORD);
    const row = await db.selectFrom("users").selectAll().executeTakeFirstOrThrow();
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
  });

  it("normalizes the email and replaces the password when run again", async () => {
    await upsertUser(db, "  Owner@Example.COM ", "first password!!");
    await upsertUser(db, EMAIL, PASSWORD);
    const users = await db.selectFrom("users").select("email").execute();
    expect(users).toEqual([{ email: EMAIL }]);
    expect(await authenticate(db, EMAIL, "first password!!")).toBeNull();
    expect(await authenticate(db, EMAIL, PASSWORD)).toMatchObject({ email: EMAIL });
  });

  it("logs in with the right password, case-insensitive email", async () => {
    await upsertUser(db, EMAIL, PASSWORD);
    expect(await authenticate(db, "OWNER@example.com", PASSWORD)).toMatchObject({ email: EMAIL });
  });

  it("rejects a wrong password", async () => {
    await upsertUser(db, EMAIL, PASSWORD);
    expect(await authenticate(db, EMAIL, "wrong password!!")).toBeNull();
  });

  it("answers the same, in a similar time, for an unknown email", async () => {
    await upsertUser(db, EMAIL, PASSWORD);
    await authenticate(db, "warm-up@example.com", PASSWORD); // computes the dummy hash once
    const time = async (email: string) => {
      const start = performance.now();
      const result = await authenticate(db, email, "wrong password!!");
      return { result, ms: performance.now() - start };
    };
    const known = await time(EMAIL);
    const unknown = await time("nobody@example.com");
    expect(known.result).toBeNull();
    expect(unknown.result).toBeNull();
    // Both paths run one Argon2id comparison (about 20 ms); without it the unknown email
    // would answer in about 1 ms.
    expect(unknown.ms).toBeGreaterThan(known.ms / 3);
  });
});

describe("sessions (ADR-052)", () => {
  it("stores only the SHA-256 hash of the token", async () => {
    const user = await upsertUser(db, EMAIL, PASSWORD);
    const { token } = await createSession(db, user.id);
    const row = await db.selectFrom("sessions").selectAll().executeTakeFirstOrThrow();
    expect(row.token_hash.equals(hashToken(token))).toBe(true);
    expect(row.token_hash.toString("utf8")).not.toContain(token);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("finds the user for a valid token", async () => {
    const user = await upsertUser(db, EMAIL, PASSWORD);
    const { token, expiresAt } = await createSession(db, user.id);
    expect(await findSessionUser(db, token)).toEqual({ id: user.id, email: EMAIL });
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(SESSION_TTL_MS - 60_000);
  });

  it("rejects missing, unknown, tampered and oversized tokens", async () => {
    const user = await upsertUser(db, EMAIL, PASSWORD);
    const { token } = await createSession(db, user.id);
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(await findSessionUser(db, undefined)).toBeNull();
    expect(await findSessionUser(db, "")).toBeNull();
    expect(await findSessionUser(db, tampered)).toBeNull();
    expect(await findSessionUser(db, "x".repeat(200))).toBeNull();
  });

  it("rejects an expired session", async () => {
    const user = await upsertUser(db, EMAIL, PASSWORD);
    const { token } = await createSession(db, user.id, new Date(Date.now() - SESSION_TTL_MS - 1000));
    expect(await findSessionUser(db, token)).toBeNull();
  });

  it("rejects a session after logout", async () => {
    const user = await upsertUser(db, EMAIL, PASSWORD);
    const { token } = await createSession(db, user.id);
    await deleteSession(db, token);
    expect(await findSessionUser(db, token)).toBeNull();
  });
});
