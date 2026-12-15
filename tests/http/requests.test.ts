// C2 through the portal itself: create a project and a request of each kind with the
// real forms, and check that the forms refuse to work without a session.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSession, upsertUser } from "../../lib/auth/accounts.ts";
import { REQUEST_KINDS } from "../../lib/db/schema.ts";
import { db, resetDatabase } from "../helpers/db.ts";
import { formFields, postForm } from "../helpers/forms.ts";

let cookie = "";

beforeEach(async () => {
  await resetDatabase();
  const user = await upsertUser(db, "owner@example.com", "correct horse battery staple");
  cookie = `portal_session=${(await createSession(db, user.id)).token}`;
});
afterAll(() => db.destroy());

async function createProjectThroughForm(): Promise<string> {
  const data = await formFields("/", cookie, "name");
  data.append("name", "Portal");
  data.append("description", "El propio portal");
  const response = await postForm("/", data, cookie);
  expect(response.status).toBe(303);
  return response.headers.get("location") ?? "";
}

describe("creating projects and requests through the portal", () => {
  it("creates a project", async () => {
    const location = await createProjectThroughForm();
    expect(location).toMatch(/^\/projects\/[0-9a-f-]{36}$/);
    expect(await db.selectFrom("projects").select("name").execute()).toEqual([{ name: "Portal" }]);
  });

  it.each(REQUEST_KINDS)("creates a request of kind %s", async (kind) => {
    const projectPath = await createProjectThroughForm();
    const data = await formFields(projectPath, cookie, "title");
    data.append("kind", kind);
    data.append("title", `Petición ${kind}`);
    data.append("body", "Lo que necesito");
    const response = await postForm(projectPath, data, cookie);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toMatch(/^\/requests\/[0-9a-f-]{36}$/);
    expect(await db.selectFrom("requests").select(["kind", "status"]).execute()).toEqual([
      { kind, status: "submitted" },
    ]);
  });

  it("shows the validation error and creates nothing with an unknown kind", async () => {
    const projectPath = await createProjectThroughForm();
    const data = await formFields(projectPath, cookie, "title");
    data.append("kind", "feature");
    data.append("title", "Algo");
    const response = await postForm(projectPath, data, cookie);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Elige el tipo de petición.");
    expect(await db.selectFrom("requests").selectAll().execute()).toEqual([]);
  });

  it("does not create anything when the session is not valid", async () => {
    const data = await formFields("/", cookie, "name");
    data.append("name", "Intruso");
    const response = await postForm("/", data, "portal_session=invented-token");
    expect(response.status).not.toBe(200);
    expect(await db.selectFrom("projects").selectAll().execute()).toEqual([]);
  });
});
