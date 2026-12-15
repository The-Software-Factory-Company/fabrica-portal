import { describe, expect, it } from "vitest";
import { ARGON2_PARAMS, hashPassword, MAX_PASSWORD_LENGTH, verifyPassword } from "../lib/auth/password.ts";

describe("password hashing (ADR-052)", () => {
  it("uses Argon2id with OWASP's minimum parameters, in PHC format", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(ARGON2_PARAMS).toMatchObject({ memory: 19456, passes: 2, parallelism: 1 });
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  });

  it("never contains the password in clear", async () => {
    const password = "correct horse battery staple";
    const hash = await hashPassword(password);
    expect(hash).not.toContain(password);
    expect(hash).not.toContain(Buffer.from(password).toString("base64").replace(/=+$/, ""));
  });

  it("uses a different salt every time", async () => {
    const [first, second] = await Promise.all([hashPassword("same password!"), hashPassword("same password!")]);
    expect(first).not.toBe(second);
  });

  it("accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("correct horse battery stapler", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("rejects malformed or tampered hashes", async () => {
    const hash = await hashPassword("correct horse battery staple");
    const tampered = `${hash.slice(0, -2)}${hash.endsWith("AA") ? "BB" : "AA"}`;
    expect(await verifyPassword("correct horse battery staple", tampered)).toBe(false);
    expect(await verifyPassword("correct horse battery staple", "not a hash")).toBe(false);
    expect(await verifyPassword("x", hash.replace("argon2id", "argon2i"))).toBe(false);
  });

  it("refuses passwords longer than the limit", async () => {
    const tooLong = "a".repeat(MAX_PASSWORD_LENGTH + 1);
    await expect(hashPassword(tooLong)).rejects.toThrow();
    expect(await verifyPassword(tooLong, await hashPassword("short password"))).toBe(false);
  });
});
