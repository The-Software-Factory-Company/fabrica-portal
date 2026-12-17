import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertNewProject,
  insertProject,
  insertRequest,
  selectProject,
  selectProjects,
  selectRequest,
  selectRequestsByProject,
  validateNewProject,
  validateRequest,
} from "../lib/data/repository.ts";
import { PROJECT_REQUEST_KINDS, REQUEST_KINDS } from "../lib/db/schema.ts";
import { db, resetDatabase } from "./helpers/db.ts";

beforeEach(resetDatabase);
afterAll(() => db.destroy());

async function newProject() {
  return insertProject(db, { name: "Portal", description: "El propio portal" });
}

describe("projects", () => {
  it("creates and lists projects, newest first", async () => {
    const first = await newProject();
    const second = await insertProject(db, { name: "Otro", description: "" });
    expect((await selectProjects(db)).map((project) => project.id)).toEqual([second.id, first.id]);
    expect(await selectProject(db, first.id)).toMatchObject({ name: "Portal" });
  });

  it("returns nothing for an id that is not a UUID instead of failing", async () => {
    expect(await selectProject(db, "not-a-uuid")).toBeUndefined();
  });
});

describe("new projects (ADR-075)", () => {
  it("validates the form", () => {
    expect(validateNewProject({ name: "  ", body: "" })).toMatchObject({
      ok: false,
      errors: { name: expect.any(String) },
    });
    expect(validateNewProject({ name: "x".repeat(121), body: "" })).toMatchObject({ ok: false });
    expect(validateNewProject({ name: "P", body: "x".repeat(10_001) })).toMatchObject({ ok: false });
    expect(validateNewProject({ name: " Tienda ", body: null })).toEqual({
      ok: true,
      value: { name: "Tienda", body: "" },
    });
  });

  it("creates the project and its new project request together", async () => {
    const { project, request } = await insertNewProject(db, { name: "Tienda", body: "Una tienda en línea" });
    expect(project).toMatchObject({ name: "Tienda", description: "" });
    expect(request).toMatchObject({
      project_id: project.id,
      kind: "new_project",
      title: "Tienda",
      body: "Una tienda en línea",
      status: "submitted",
    });
    expect(await selectRequestsByProject(db, project.id)).toHaveLength(1);
  });

  it("allows only one new project request per project, also in the database", async () => {
    const { project } = await insertNewProject(db, { name: "Tienda", body: "" });
    expect(validateRequest({ projectId: project.id, kind: "new_project", title: "Otra", body: "" })).toMatchObject({
      ok: false,
      errors: { kind: expect.any(String) },
    });
    await expect(
      insertRequest(db, { projectId: project.id, kind: "new_project", title: "Otra", body: "" }),
    ).rejects.toThrow(/requests_one_new_project_idx/);
    await insertRequest(db, { projectId: project.id, kind: "change", title: "Cambio", body: "" });
    expect(await selectRequestsByProject(db, project.id)).toHaveLength(2);
  });
});

describe("requests (C2: the three kinds)", () => {
  it.each(PROJECT_REQUEST_KINDS)("creates a request of kind %s inside a project", async (kind) => {
    const project = await newProject();
    const result = validateRequest({ projectId: project.id, kind, title: `Petición ${kind}`, body: "Detalle" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const request = await insertRequest(db, result.value);
    expect(request).toMatchObject({ kind, status: "submitted", project_id: project.id });
    expect(await selectRequestsByProject(db, project.id)).toHaveLength(1);
  });

  it("supports exactly the three kinds of the MVP", () => {
    expect(REQUEST_KINDS).toEqual(["new_project", "change", "bug"]);
  });

  it("rejects an unknown kind, in validation and in the database", async () => {
    const project = await newProject();
    expect(validateRequest({ projectId: project.id, kind: "feature", title: "x", body: "" })).toMatchObject({
      ok: false,
      errors: { kind: expect.any(String) },
    });
    await expect(
      // @ts-expect-error: the type system already forbids it; the database must too.
      insertRequest(db, { projectId: project.id, kind: "feature", title: "x", body: "" }),
    ).rejects.toThrow(/requests_kind_check/);
  });

  it("rejects a missing title and an invalid project id", () => {
    expect(validateRequest({ projectId: "abc", kind: "bug", title: " ", body: "" })).toMatchObject({
      ok: false,
      errors: { projectId: expect.any(String), title: expect.any(String) },
    });
  });

  it("does not allow a request without an existing project", async () => {
    await expect(
      insertRequest(db, { projectId: "0193c4a0-0000-7000-8000-000000000000", kind: "bug", title: "x", body: "" }),
    ).rejects.toThrow(/foreign key/);
  });

  it("shows a request with its empty conversation, description, deliveries and zero cost", async () => {
    const project = await newProject();
    const request = await insertRequest(db, { projectId: project.id, kind: "change", title: "Cambio", body: "" });
    expect(await selectRequest(db, request.id)).toMatchObject({
      id: request.id,
      project_name: "Portal",
      messages: [],
      descriptions: [],
      deliveries: [],
      totalCostUsd: "0",
    });
  });

  it("adds up the cost of a request", async () => {
    const project = await newProject();
    const request = await insertRequest(db, { projectId: project.id, kind: "bug", title: "Error", body: "" });
    await db
      .insertInto("costs")
      .values([
        {
          request_id: request.id,
          agent: "analyst",
          model: "m",
          input_tokens: 10,
          output_tokens: 5,
          cost_usd: "0.0125",
        },
        { request_id: request.id, agent: "builder", model: "m", input_tokens: 10, output_tokens: 5, cost_usd: 1.5 },
      ])
      .execute();
    expect((await selectRequest(db, request.id))?.totalCostUsd).toBe("1.512500");
  });
});
