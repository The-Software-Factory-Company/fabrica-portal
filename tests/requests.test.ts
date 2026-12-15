import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertProject,
  insertRequest,
  selectProject,
  selectProjects,
  selectRequest,
  selectRequestsByProject,
  validateProject,
  validateRequest,
} from "../lib/data/repository.ts";
import { REQUEST_KINDS } from "../lib/db/schema.ts";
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

  it("validates the form", () => {
    expect(validateProject({ name: "  ", description: "" })).toMatchObject({ ok: false });
    expect(validateProject({ name: "x".repeat(121), description: "" })).toMatchObject({ ok: false });
    expect(validateProject({ name: " Portal ", description: null })).toEqual({
      ok: true,
      value: { name: "Portal", description: "" },
    });
  });

  it("returns nothing for an id that is not a UUID instead of failing", async () => {
    expect(await selectProject(db, "not-a-uuid")).toBeUndefined();
  });
});

describe("requests (C2: the three kinds)", () => {
  it.each(REQUEST_KINDS)("creates a request of kind %s", async (kind) => {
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
    expect((await selectRequest(db, request.id))?.totalCostUsd).toBe("1.5125");
  });
});
