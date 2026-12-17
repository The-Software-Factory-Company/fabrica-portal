// The analyst's flow through the portal's own forms (M3): the client talks to the simulated
// analyst, the owner returns the first description with a comment and approves the second.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSession, upsertUser } from "../../lib/auth/accounts.ts";
import { insertNewProject } from "../../lib/data/repository.ts";
import { db, resetDatabase } from "../helpers/db.ts";
import { baseUrl, formFields, postForm } from "../helpers/forms.ts";

let cookie = "";
let path = "";
let requestId = "";

beforeEach(async () => {
  await resetDatabase();
  const user = await upsertUser(db, "owner@example.com", "correct horse battery staple");
  cookie = `portal_session=${(await createSession(db, user.id)).token}`;
  const { request } = await insertNewProject(db, { name: "Tienda", body: "Una tienda en línea" });
  requestId = request.id;
  path = `/requests/${request.id}`;
});
afterAll(() => db.destroy());

async function post(field: string, values: Record<string, string>): Promise<Response> {
  const data = await formFields(path, cookie, field);
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  const response = await postForm(path, data, cookie);
  expect(response.status).toBe(200);
  return response;
}

async function requestStatus() {
  return (await db.selectFrom("requests").select("status").where("id", "=", requestId).executeTakeFirstOrThrow())
    .status;
}

describe("the analyst's conversation through the portal", () => {
  it("goes from the first message to the owner's approval", async () => {
    for (const content of ["Quiero vender ropa", "Mis clientes", "Que puedan pagar"])
      await post("content", { content });
    expect(await requestStatus()).toBe("awaiting_approval");

    let html = await (await fetch(`${baseUrl}${path}`, { headers: { cookie } })).text();
    expect(html).toContain("(analista simulado)");
    expect(html).toContain("Pendiente de aprobación");
    expect(html).not.toContain('name="content"');

    // Returning without a comment changes nothing.
    const refused = await post("comment", { comment: " " });
    expect(await refused.text()).toContain("Para devolver la descripción, escribe un comentario.");
    expect(await requestStatus()).toBe("awaiting_approval");

    await post("comment", { comment: "Falta el envío a domicilio" });
    expect(await requestStatus()).toBe("in_analysis");
    html = await (await fetch(`${baseUrl}${path}`, { headers: { cookie } })).text();
    expect(html).toMatch(/<strong>Propietario(<!-- -->)?:<\/strong>/);
    expect(html).toContain("Falta el envío a domicilio");
    expect(html).toContain("Devuelta");

    await post("content", { content: "Sí, con envío" });
    expect(await requestStatus()).toBe("awaiting_approval");
    await post("descriptionId", {});
    expect(await requestStatus()).toBe("approved");
    const statuses = await db.selectFrom("descriptions").select("status").orderBy("created_at").execute();
    expect(statuses.map((row) => row.status)).toEqual(["returned", "approved"]);
    expect(
      Number(
        (
          await db
            .selectFrom("costs")
            .select((eb) => eb.fn.count("id").as("n"))
            .executeTakeFirstOrThrow()
        ).n,
      ),
    ).toBe(5);
  });

  it("shows the pause and lists the request on the home page", async () => {
    await db
      .updateTable("requests")
      .set({ status: "in_analysis", analysis_paused_at: new Date() })
      .where("id", "=", requestId)
      .execute();
    const html = await (await fetch(`${baseUrl}${path}`, { headers: { cookie } })).text();
    expect(html).toContain("La conversación está en pausa");
    expect(html).not.toContain('name="content"');
    const home = await (await fetch(`${baseUrl}/`, { headers: { cookie } })).text();
    expect(home).toContain("Conversaciones en pausa por el tope de gasto");
    expect(home).toContain(path);
  });

  it("refuses the conversation's actions without a session", async () => {
    const data = await formFields(path, cookie, "content");
    data.append("content", "Hola");
    const response = await postForm(path, data);
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "", baseUrl).pathname).toBe("/login");
    expect(await db.selectFrom("messages").selectAll().execute()).toEqual([]);
  });
});
