// Login and logout through the real forms (ADR-048, ADR-052).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { upsertUser } from "../../lib/auth/accounts.ts";
import { db, resetDatabase } from "../helpers/db.ts";
import { baseUrl, formFields, postForm } from "../helpers/forms.ts";

const EMAIL = "owner@example.com";
const PASSWORD = "correct horse battery staple";

beforeEach(async () => {
  await resetDatabase();
  await upsertUser(db, EMAIL, PASSWORD);
});
afterAll(() => db.destroy());

async function login(email: string, password: string) {
  const data = await formFields("/login");
  data.append("email", email);
  data.append("password", password);
  return postForm("/login", data);
}

function sessionCookie(response: Response): string | undefined {
  return response.headers.getSetCookie().find((cookie) => cookie.startsWith("portal_session="));
}

describe("login form", () => {
  it("logs in with the right password and sets a protected session cookie", async () => {
    const response = await login(EMAIL, PASSWORD);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    const cookie = sessionCookie(response);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Expires=/);
    expect(cookie).toMatch(/Secure/i); // production build

    const home = await fetch(`${baseUrl}/`, { headers: { cookie: cookie?.split(";")[0] ?? "" }, redirect: "manual" });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain(EMAIL);
  });

  it("rejects a wrong password and an unknown email with the same message, without a cookie", async () => {
    for (const [email, password] of [
      [EMAIL, "wrong password!!"],
      ["nobody@example.com", PASSWORD],
    ]) {
      const response = await login(email, password);
      expect(response.status).toBe(200);
      expect(sessionCookie(response)).toBeUndefined();
      expect(await response.text()).toContain("Correo o contraseña incorrectos.");
    }
  });

  it("logs out and the old session no longer works", async () => {
    const cookie = sessionCookie(await login(EMAIL, PASSWORD))?.split(";")[0] ?? "";
    const response = await postForm("/", await formFields("/", cookie), cookie);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
    const after = await fetch(`${baseUrl}/`, { headers: { cookie }, redirect: "manual" });
    expect(after.status).toBe(307);
  });
});
