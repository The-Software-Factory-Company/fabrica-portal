// No page of the portal opens without a valid session (ADR-052). Runs against the built
// portal (next start), so it checks what a browser would actually get.
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { createSession, SESSION_TTL_MS, upsertUser } from "../../lib/auth/accounts.ts";
import { insertProject, insertRequest } from "../../lib/data/repository.ts";
import { db, resetDatabase } from "../helpers/db.ts";

const baseUrl = inject("baseUrl");
const SECRET_NAME = "Proyecto confidencial";
let projectPath = "";
let requestPath = "";

beforeEach(async () => {
  await resetDatabase();
  const project = await insertProject(db, { name: SECRET_NAME, description: "" });
  const request = await insertRequest(db, { projectId: project.id, kind: "bug", title: "Error secreto", body: "" });
  projectPath = `/projects/${project.id}`;
  requestPath = `/requests/${request.id}`;
});
afterAll(() => db.destroy());

async function get(path: string, token?: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    redirect: "manual",
    headers: token ? { cookie: `portal_session=${token}` } : {},
  });
  return { status: response.status, location: response.headers.get("location"), body: await response.text() };
}

async function ownerToken(now?: Date) {
  const user = await upsertUser(db, "owner@example.com", "correct horse battery staple");
  return (await createSession(db, user.id, now)).token;
}

function expectRedirectToLogin(response: Awaited<ReturnType<typeof get>>) {
  expect(response.status).toBe(307);
  expect(new URL(response.location ?? "", baseUrl).pathname).toBe("/login");
  expect(response.body).not.toContain(SECRET_NAME);
}

describe("access to the portal", () => {
  it("shows the login page without a session", async () => {
    const response = await get("/login");
    expect(response.status).toBe(200);
    expect(response.body).toContain("Entrar");
  });

  it("redirects every page to /login without a cookie", async () => {
    for (const path of ["/", projectPath, requestPath]) expectRedirectToLogin(await get(path));
  });

  it("redirects with a made-up or tampered cookie", async () => {
    const token = await ownerToken();
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    for (const path of ["/", projectPath, requestPath]) {
      expectRedirectToLogin(await get(path, "invented-token"));
      expectRedirectToLogin(await get(path, tampered));
    }
  });

  it("redirects with an expired session", async () => {
    const token = await ownerToken(new Date(Date.now() - SESSION_TTL_MS - 1000));
    for (const path of ["/", projectPath, requestPath]) expectRedirectToLogin(await get(path, token));
  });

  it("opens the pages with a valid session", async () => {
    const token = await ownerToken();
    const home = await get("/", token);
    expect(home.status).toBe(200);
    expect(home.body).toContain(SECRET_NAME);
    expect((await get(projectPath, token)).body).toContain("Error secreto");
    expect((await get(requestPath, token)).body).toContain("Error secreto");
  });

  it("answers 404, not an error, for an id that does not exist or is not valid", async () => {
    const token = await ownerToken();
    expect((await get("/projects/not-a-uuid", token)).status).toBe(404);
    expect((await get("/requests/0193c4a0-0000-7000-8000-000000000000", token)).status).toBe(404);
  });
});
