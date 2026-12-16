import Link from "next/link";
import { listProjects } from "@/lib/data/portal.ts";
import { formatDate } from "@/lib/labels.ts";
import { NewProjectForm } from "./forms.tsx";

export default async function ProjectsPage() {
  const projects = await listProjects();
  return (
    <main>
      <h1>Proyectos</h1>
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
