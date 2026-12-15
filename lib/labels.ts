// Texts shown to the user for internal values (ADR-050: the interface is in Spanish).
import type { RequestKind, RequestStatus } from "./db/schema.ts";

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

const dateFormat = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" });

export function formatDate(date: Date): string {
  return dateFormat.format(date);
}
