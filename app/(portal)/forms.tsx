"use client";

import { useActionState } from "react";
import { PROJECT_REQUEST_KINDS } from "@/lib/db/schema.ts";
import { REQUEST_KIND_LABELS } from "@/lib/labels.ts";
import { createNewProject, createRequest, type FormState } from "./actions.ts";

function FieldError({ message }: { message?: string }) {
  return message ? <span className="error">{message}</span> : null;
}

// Creates the project and its "new project" request at once (ADR-075).
export function NewProjectForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(createNewProject, undefined);
  return (
    <form action={action} className="stack">
      <label>
        Nombre del proyecto
        <input name="name" required maxLength={120} />
        <FieldError message={state?.errors?.name} />
      </label>
      <label>
        Qué necesitas
        <textarea name="body" rows={5} maxLength={10000} />
        <FieldError message={state?.errors?.body} />
      </label>
      <button type="submit" disabled={pending}>
        Pedir proyecto nuevo
      </button>
    </form>
  );
}

export function NewRequestForm({ projectId }: { projectId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createRequest, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="projectId" value={projectId} />
      <FieldError message={state?.errors?.projectId} />
      <label>
        Tipo
        <select name="kind" required defaultValue="">
          <option value="" disabled>
            Elige un tipo
          </option>
          {PROJECT_REQUEST_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {REQUEST_KIND_LABELS[kind]}
            </option>
          ))}
        </select>
        <FieldError message={state?.errors?.kind} />
      </label>
      <label>
        Título
        <input name="title" required maxLength={200} />
        <FieldError message={state?.errors?.title} />
      </label>
      <label>
        Qué necesitas
        <textarea name="body" rows={5} maxLength={10000} />
        <FieldError message={state?.errors?.body} />
      </label>
      <button type="submit" disabled={pending}>
        Crear petición
      </button>
    </form>
  );
}
