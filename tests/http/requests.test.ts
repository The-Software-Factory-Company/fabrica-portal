// C2 through the portal itself: request a new project, and a change and a bug inside it,
// with the real forms (ADR-075); and check that the forms refuse to work without a session.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSession, upsertUser } from "../../lib/auth/accounts.ts";
import { PROJECT_REQUEST_KINDS } from "../../lib/db/schema.ts";
import { db, resetDatabase } from "../helpers/db.ts";
import { baseUrl, formFields, postForm } from "../helpers/forms.ts";

let cookie = "";

beforeEach(async () => {
  await resetDatabase();
  const user = await upsertUser(db, "owner@example.com", "correct horse battery staple");
  cookie = `portal_session=${(await createSession(db, user.id)).token}`;
});
afterAll(() => db.destroy());

/** Requests a new project through the home page form; returns the project's path. */
async function createProjectThroughForm(): Promise<string> {
  const data = await formFields("/", cookie, "name");
  data.append("name", "Portal");
  data.append("body", "El propio portal");
  const response = await postForm("/", data, cookie);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toMatch(/^\/requests\/[0-9a-f-]{36}$/);
  const project = await db.selectFrom("projects").select("id").executeTakeFirstOrThrow();
  return `/projects/${project.id}`;
}

describe("creating projects and requests through the portal", () => {
  it("creates the project and its new project request at once", async () => {
    await createProjectThroughForm();
    expect(await db.selectFrom("projects").select(["name", "description"]).execute()).toEqual([
      { name: "Portal", description: "" },
    ]);
    expect(await db.selectFrom("requests").select(["kind", "title", "body", "status"]).execute()).toEqual([
      { kind: "new_project", title: "Portal", body: "El propio portal", status: "submitted" },
    ]);
  });

  it("creates nothing when the project has no name", async () => {
    const data = await formFields("/", cookie, "name");
    data.append("name", " ");
    const response = await postForm("/", data, cookie);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Escribe un nombre.");
    expect(await db.selectFrom("projects").selectAll().execute()).toEqual([]);
    expect(await db.selectFrom("requests").selectAll().execute()).toEqual([]);
  });

  it.each(PROJECT_REQUEST_KINDS)("creates a request of kind %s inside a project", async (kind) => {
    const projectPath = await createProjectThroughForm();
    const data = await formFields(projectPath, cookie, "title");
    data.append("kind", kind);
    data.append("title", `Petición ${kind}`);
    data.append("body", "Lo que necesito");
    const response = await postForm(projectPath, data, cookie);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toMatch(/^\/requests\/[0-9a-f-]{36}$/);
    expect(await db.selectFrom("requests").select(["kind", "status"]).where("kind", "=", kind).execute()).toEqual([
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
    expect(await db.selectFrom("requests").select("kind").execute()).toEqual([{ kind: "new_project" }]);
  });

  it("does not offer a new project inside a project, and refuses it if posted", async () => {
    const projectPath = await createProjectThroughForm();
    const html = await (await fetch(`${baseUrl}${projectPath}`, { headers: { cookie } })).text();
    expect(html).not.toContain('value="new_project"');
    const data = await formFields(projectPath, cookie, "title");
    data.append("kind", "new_project");
    data.append("title", "Otro proyecto");
    const response = await postForm(projectPath, data, cookie);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Un proyecto nuevo se pide desde la página de proyectos.");
    expect(await db.selectFrom("requests").select("kind").execute()).toEqual([{ kind: "new_project" }]);
  });

  it("does not create anything when the session is not valid", async () => {
    const data = await formFields("/", cookie, "name");
    data.append("name", "Intruso");
    const response = await postForm("/", data, "portal_session=invented-token");
    expect(response.status).not.toBe(200);
    expect(await db.selectFrom("projects").selectAll().execute()).toEqual([]);
  });
});
