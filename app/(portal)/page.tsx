import Link from "next/link";
import { listPausedRequests, listProjects } from "@/lib/data/portal.ts";
import { formatDate } from "@/lib/labels.ts";
import { NewProjectForm } from "./forms.tsx";

export default async function ProjectsPage() {
  const [projects, paused] = await Promise.all([listProjects(), listPausedRequests()]);
  return (
    <main>
      <h1>Proyectos</h1>
      {paused.length > 0 && (
        <section className="card">
          <h2>Conversaciones en pausa por el tope de gasto</h2>
          <ul className="list">
            {paused.map((request) => (
              <li key={request.id}>
                <Link href={`/requests/${request.id}`}>{request.title}</Link>{" "}
                <span className="muted">· {request.project_name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {projects.length === 0 ? (
        <p className="muted">Todavía no hay proyectos.</p>
      ) : (
        <ul className="list">
          {projects.map((project) => (
            <li key={project.id}>
              <Link href={`/projects/${project.id}`}>{project.name}</Link>{" "}
              <span className="muted">· {formatDate(project.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
      <section className="card">
        <h2>Proyecto nuevo</h2>
        <NewProjectForm />
      </section>
    </main>
  );
}
