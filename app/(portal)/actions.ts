"use server";

// Every action checks the session itself: the client is never trusted (ADR-052).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { endSession, verifySession } from "@/lib/auth/session.ts";
import {
  insertNewProject,
  insertRequest,
  selectProject,
  validateNewProject,
  validateRequest,
} from "@/lib/data/repository.ts";
import { getDb } from "@/lib/db/client.ts";

export type FormState = { errors?: Record<string, string> } | undefined;

// A new project is requested by creating the project and its first request at once (ADR-075).
export async function createNewProject(_state: FormState, formData: FormData): Promise<FormState> {
  await verifySession();
  const result = validateNewProject({ name: formData.get("name"), body: formData.get("body") });
  if (!result.ok) return { errors: result.errors };
  const { request } = await insertNewProject(getDb(), result.value);
  revalidatePath("/");
  redirect(`/requests/${request.id}`);
}

export async function createRequest(_state: FormState, formData: FormData): Promise<FormState> {
  await verifySession();
  const result = validateRequest({
    projectId: formData.get("projectId"),
    kind: formData.get("kind"),
    title: formData.get("title"),
    body: formData.get("body"),
  });
  if (!result.ok) return { errors: result.errors };
  const db = getDb();
  if (!(await selectProject(db, result.value.projectId))) return { errors: { projectId: "El proyecto no existe." } };
  const request = await insertRequest(db, result.value);
  revalidatePath(`/projects/${result.value.projectId}`);
  redirect(`/requests/${request.id}`);
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}
