import Link from "next/link";
import { notFound } from "next/navigation";
import { getRequest } from "@/lib/data/portal.ts";
import {
  DESCRIPTION_STATUS_LABELS,
  formatDate,
  MESSAGE_AUTHOR_LABELS,
  REQUEST_KIND_LABELS,
  REQUEST_STATUS_LABELS,
} from "@/lib/labels.ts";
import { DecisionForms, MessageForm, RetryForm } from "../../forms.tsx";

export default async function RequestPage({ params }: PageProps<"/requests/[requestId]">) {
  const { requestId } = await params;
  const request = await getRequest(requestId);
  if (!request) notFound();
  const open = request.status === "submitted" || request.status === "in_analysis";
  const lastMessage = request.messages.at(-1);
  // The analyst owes an answer when the last word is the client's or the owner's.
  const unanswered = request.status === "in_analysis" && lastMessage !== undefined && lastMessage.author !== "analyst";
  const draft = request.descriptions.find((description) => description.status === "draft");
  return (
    <main>
      <p>
        <Link href={`/projects/${request.project_id}`}>← {request.project_name}</Link>
      </p>
      <h1>{request.title}</h1>
      <p>
        <span className="badge">{REQUEST_KIND_LABELS[request.kind]}</span>{" "}
        <span className="muted">
          {REQUEST_STATUS_LABELS[request.status]} · {formatDate(request.created_at)}
        </span>
      </p>
      {request.body && <p style={{ whiteSpace: "pre-wrap" }}>{request.body}</p>}

      <section className="card">
        <h2>Conversación</h2>
        {request.messages.length === 0 ? (
          <p className="muted">
            Cuéntale al analista lo que necesitas; te hará preguntas antes de proponer una descripción.
          </p>
        ) : (
          <ul className="list">
            {request.messages.map((message) => (
              <li key={message.id}>
                <strong>{MESSAGE_AUTHOR_LABELS[message.author]}</strong>{" "}
                <span className="muted">· {formatDate(message.created_at)}</span>
                <div style={{ whiteSpace: "pre-wrap" }}>{message.content}</div>
              </li>
            ))}
          </ul>
        )}
        {request.analysis_paused_at ? (
          <p className="error">
            La conversación está en pausa: la siguiente respuesta del analista superaría el tope de gasto de esta
            conversación. El propietario lo revisará.
          </p>
        ) : (
          unanswered && (
            <>
              <p className="muted">El analista no ha respondido al último mensaje.</p>
              <RetryForm requestId={request.id} />
            </>
          )
        )}
        {open && !request.analysis_paused_at && !unanswered && <MessageForm requestId={request.id} />}
        {request.status === "awaiting_approval" && (
          <p className="muted">La conversación sigue cuando el propietario decide sobre la descripción.</p>
        )}
      </section>

      <section className="card">
        <h2>Descripción</h2>
        {request.descriptions.length === 0 ? (
          <p className="muted">Sin descripción todavía.</p>
        ) : (
          request.descriptions.toReversed().map((description) => (
            <div key={description.id} className="stack">
              <p>
                <span className="badge">{DESCRIPTION_STATUS_LABELS[description.status]}</span>{" "}
                <span className="muted">{formatDate(description.created_at)}</span>
              </p>
              <p style={{ whiteSpace: "pre-wrap" }}>
                <strong>Qué se hará:</strong> {description.scope}
              </p>
              <p style={{ whiteSpace: "pre-wrap" }}>
                <strong>Qué queda fuera:</strong> {description.out_of_scope}
              </p>
              <p style={{ whiteSpace: "pre-wrap" }}>
                <strong>Cómo se acepta:</strong> {description.acceptance_criteria}
              </p>
              {description.id === draft?.id && request.status === "awaiting_approval" && (
                <DecisionForms requestId={request.id} descriptionId={description.id} />
              )}
            </div>
          ))
        )}
      </section>

      <section className="card">
        <h2>Entregas</h2>
        {request.deliveries.length === 0 ? (
          <p className="muted">Sin entregas todavía.</p>
        ) : (
          <ul className="list">
            {request.deliveries.map((delivery) => (
              <li key={delivery.id}>
                {delivery.pull_request_url ? <a href={delivery.pull_request_url}>Pull request</a> : "Sin PR"} ·{" "}
                {delivery.status}
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="muted">Coste acumulado: {Number(request.totalCostUsd).toFixed(4)} USD</p>
    </main>
  );
}
