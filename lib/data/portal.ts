// Data Access Layer: the only entry point from pages to the data. Every function checks
// the session first, so no page can read data without a valid session (ADR-052).
import "server-only";
import { verifySession } from "../auth/session.ts";
import { getDb } from "../db/client.ts";
import {
  selectPausedRequests,
  selectProject,
  selectProjects,
  selectRequest,
  selectRequestsByProject,
} from "./repository.ts";

export async function listProjects() {
  await verifySession();
  return selectProjects(getDb());
}

export async function getProject(id: string) {
  await verifySession();
  return selectProject(getDb(), id);
}

export async function listRequests(projectId: string) {
  await verifySession();
  return selectRequestsByProject(getDb(), projectId);
}

export async function getRequest(id: string) {
  await verifySession();
  return selectRequest(getDb(), id);
}

export async function listPausedRequests() {
  await verifySession();
  return selectPausedRequests(getDb());
}
