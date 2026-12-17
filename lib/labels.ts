// Texts shown to the user for internal values (ADR-050: the interface is in Spanish).
import type { DescriptionStatus, MessageAuthor, RequestKind, RequestStatus } from "./db/schema.ts";

export const REQUEST_KIND_LABELS: Record<RequestKind, string> = {
  new_project: "Proyecto nuevo",
  change: "Cambio",
  bug: "Error",
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  submitted: "Recibida",
  in_analysis: "En análisis",
  awaiting_approval: "Pendiente de aprobación",
  approved: "Aprobada",
  building: "En construcción",
  in_review: "En revisión",
  accepted: "Aceptada",
  returned: "Devuelta",
  cancelled: "Cancelada",
};

export const MESSAGE_AUTHOR_LABELS: Record<MessageAuthor, string> = {
  client: "Cliente",
  analyst: "Analista",
  owner: "Propietario",
};

export const DESCRIPTION_STATUS_LABELS: Record<DescriptionStatus, string> = {
  draft: "Pendiente de aprobación",
  approved: "Aprobada",
  returned: "Devuelta",
};

const dateFormat = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" });

export function formatDate(date: Date): string {
  return dateFormat.format(date);
}
