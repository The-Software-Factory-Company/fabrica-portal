"use server";

// Every action checks the session itself: the client is never trusted (ADR-052).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { endSession, verifySession } from "@/lib/auth/session.ts";
import {
  insertProject,
  insertRequest,
  selectProject,
  validateProject,
  validateRequest,
} from "@/lib/data/repository.ts";
import { getDb } from "@/lib/db/client.ts";

export type FormState = { errors?: Record<string, string> } | undefined;

export async function createProject(_state: FormState, formData: FormData): Promise<FormState> {
  await verifySession();
  const result = validateProject({ name: formData.get("name"), description: formData.get("description") });
  if (!result.ok) return { errors: result.errors };
  const project = await insertProject(getDb(), result.value);
  revalidatePath("/");
  redirect(`/projects/${project.id}`);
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
