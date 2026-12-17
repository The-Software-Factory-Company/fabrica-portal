"use client";

import { useActionState } from "react";
import { PROJECT_REQUEST_KINDS } from "@/lib/db/schema.ts";
import { REQUEST_KIND_LABELS } from "@/lib/labels.ts";
import {
  approve,
  createNewProject,
  createRequest,
  type FormState,
  giveBack,
  retryAnalystTurn,
  sendMessage,
} from "./actions.ts";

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

// The client's message to the analyst. The form is remounted after each success, so the
// textarea is emptied; on an error it keeps what was written.
export function MessageForm({ requestId }: { requestId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(sendMessage, undefined);
  return (
    <form key={state?.done} action={action} className="stack">
      <input type="hidden" name="requestId" value={requestId} />
      <label>
        Tu mensaje
        <textarea name="content" rows={4} required maxLength={10000} />
        <FieldError message={state?.errors?.content} />
      </label>
      <button type="submit" disabled={pending}>
        {pending ? "El analista está respondiendo…" : "Enviar"}
      </button>
    </form>
  );
}

export function RetryForm({ requestId }: { requestId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(retryAnalystTurn, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="requestId" value={requestId} />
      <button type="submit" disabled={pending}>
        {pending ? "Preguntando al analista…" : "Volver a preguntar al analista"}
      </button>{" "}
      <FieldError message={state?.errors?.retry} />
    </form>
  );
}

// The owner's decision on the draft (ADR-091): approve it, or return it with a comment.
export function DecisionForms({ requestId, descriptionId }: { requestId: string; descriptionId: string }) {
  const [approveState, approveAction, approving] = useActionState<FormState, FormData>(approve, undefined);
  const [returnState, returnAction, returning] = useActionState<FormState, FormData>(giveBack, undefined);
  return (
    <div className="decision">
      <form action={approveAction}>
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="descriptionId" value={descriptionId} />
        <button type="submit" disabled={approving || returning}>
          Aprobar
        </button>{" "}
        <FieldError message={approveState?.errors?.decision} />
      </form>
      <form action={returnAction} className="stack">
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="descriptionId" value={descriptionId} />
        <label>
          Comentario para devolverla
          <textarea name="comment" rows={3} required maxLength={10000} />
          <FieldError message={returnState?.errors?.comment} />
        </label>
        <button type="submit" className="secondary" disabled={approving || returning}>
          {returning ? "Devolviendo…" : "Devolver"}
        </button>
      </form>
    </div>
  );
}
