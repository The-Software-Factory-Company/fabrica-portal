"use server";

// Every action checks the session itself: the client is never trusted (ADR-052).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { analystConfig } from "@/lib/analyst/config.ts";
import { approveDescription, retryAnalyst, returnDescription, sendClientMessage } from "@/lib/analyst/conversation.ts";
import { createProvider } from "@/lib/analyst/providers/index.ts";
import { endSession, verifySession } from "@/lib/auth/session.ts";
import {
  insertNewProject,
  insertRequest,
  selectProject,
  validateNewProject,
  validateRequest,
} from "@/lib/data/repository.ts";
import { getDb } from "@/lib/db/client.ts";

// done changes on every success, so a form can clear its fields after sending.
export type FormState = { errors?: Record<string, string>; done?: number } | undefined;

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

// The conversation with the analyst (M3). The request id travels in the form, so it is
// validated in lib/analyst/conversation.ts like any other input.
export async function sendMessage(_state: FormState, formData: FormData): Promise<FormState> {
  await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const result = await sendClientMessage(
    getDb(),
    createProvider(analystConfig),
    analystConfig,
    requestId,
    formData.get("content"),
  );
  revalidatePath(`/requests/${requestId}`);
  if (!result.ok && result.outcome === "rejected") return { errors: { content: result.error } };
  return { done: Date.now() };
}

export async function retryAnalystTurn(_state: FormState, formData: FormData): Promise<FormState> {
  await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const result = await retryAnalyst(getDb(), createProvider(analystConfig), analystConfig, requestId);
  revalidatePath(`/requests/${requestId}`);
  return result.ok ? undefined : { errors: { retry: result.error } };
}

// Only the owner reviews a description (ADR-085); in the local MVP every user is the owner.
export async function approve(_state: FormState, formData: FormData): Promise<FormState> {
  const user = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const result = await approveDescription(getDb(), requestId, String(formData.get("descriptionId") ?? ""), user.id);
  revalidatePath(`/requests/${requestId}`);
  return result.ok ? undefined : { errors: { decision: result.error } };
}

export async function giveBack(_state: FormState, formData: FormData): Promise<FormState> {
  const user = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const result = await returnDescription(
    getDb(),
    createProvider(analystConfig),
    analystConfig,
    requestId,
    String(formData.get("descriptionId") ?? ""),
    user.id,
    formData.get("comment"),
  );
  revalidatePath(`/requests/${requestId}`);
  return result.ok ? { done: Date.now() } : { errors: { comment: result.error } };
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}
