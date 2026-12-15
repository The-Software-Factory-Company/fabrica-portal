import Link from "next/link";
import { notFound } from "next/navigation";
import { getRequest } from "@/lib/data/portal.ts";
import { formatDate, REQUEST_KIND_LABELS, REQUEST_STATUS_LABELS } from "@/lib/labels.ts";

export default async function RequestPage({ params }: PageProps<"/requests/[requestId]">) {
  const { requestId } = await params;
  const request = await getRequest(requestId);
  if (!request) notFound();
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
          <p className="muted">El analista llegará en M3.</p>
        ) : (
          <ul className="list">
            {request.messages.map((message) => (
              <li key={message.id}>
                <strong>{message.author === "client" ? "Cliente" : "Analista"}:</strong> {message.content}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Descripción</h2>
        {request.descriptions.length === 0 ? (
          <p className="muted">Sin descripción todavía.</p>
        ) : (
          request.descriptions.map((description) => (
            <div key={description.id}>
              <p>
                <strong>Qué se hará:</strong> {description.scope}
              </p>
              <p>
                <strong>Qué queda fuera:</strong> {description.out_of_scope}
              </p>
              <p>
                <strong>Cómo se acepta:</strong> {description.acceptance_criteria}
              </p>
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
