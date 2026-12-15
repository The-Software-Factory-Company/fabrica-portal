import Link from "next/link";
import { notFound } from "next/navigation";
import { getProject, listRequests } from "@/lib/data/portal.ts";
import { formatDate, REQUEST_KIND_LABELS, REQUEST_STATUS_LABELS } from "@/lib/labels.ts";
import { NewRequestForm } from "../../forms.tsx";

export default async function ProjectPage({ params }: PageProps<"/projects/[projectId]">) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) notFound();
  const requests = await listRequests(project.id);
  return (
    <main>
      <p>
        <Link href="/">← Proyectos</Link>
      </p>
      <h1>{project.name}</h1>
      {project.description && <p>{project.description}</p>}
      <h2>Peticiones</h2>
      {requests.length === 0 ? (
        <p className="muted">Todavía no hay peticiones.</p>
      ) : (
        <ul className="list">
          {requests.map((request) => (
            <li key={request.id}>
              <span className="badge">{REQUEST_KIND_LABELS[request.kind]}</span>{" "}
              <Link href={`/requests/${request.id}`}>{request.title}</Link>{" "}
              <span className="muted">
                · {REQUEST_STATUS_LABELS[request.status]} · {formatDate(request.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <section className="card">
        <h2>Nueva petición</h2>
        <NewRequestForm projectId={project.id} />
      </section>
    </main>
  );
}
