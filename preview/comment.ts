// The single comment the poller keeps up to date on each pull request (ADR-062).
// The hidden marker identifies it; the text is Spanish because the owner reads it.

export const COMMENT_MARKER = "<!-- fabrica-preview -->";

export type CommentState =
  | { status: "building"; sha: string }
  | { status: "ready"; sha: string; url: string; email: string }
  | { status: "failed"; sha: string; phase: string; detail: string }
  | { status: "isolation-failed"; sha: string; failures: string[] }
  | { status: "evicted"; sha: string }
  | { status: "closed" }
  | { status: "ineligible"; reason: "fork" | "author"; author: string };

const short = (sha: string) => sha.slice(0, 7);

export function renderComment(state: CommentState): string {
  const lines: string[] = [COMMENT_MARKER, "### Entorno de prueba", ""];
  switch (state.status) {
    case "building":
      lines.push(`⏳ Creando el entorno para \`${short(state.sha)}\`…`);
      break;
    case "ready":
      lines.push(
        `✅ Listo: **${state.url}**`,
        "",
        `Commit desplegado: \`${short(state.sha)}\`. Se abre solo desde el Mac del propietario.`,
        `Entra con \`${state.email}\` y la contraseña de los entornos de prueba (Llavero: \`fabrica-preview-owner-password\`).`,
        "Aislamiento comprobado antes de anunciarlo (ADR-072).",
      );
      break;
    case "failed":
      lines.push(
        `❌ No se pudo crear el entorno para \`${short(state.sha)}\` (fase: ${state.phase}).`,
        "",
        "```",
        truncate(state.detail, 1500),
        "```",
        "Se volverá a intentar con el próximo push.",
      );
      break;
    case "isolation-failed":
      lines.push(
        `🛑 Aislamiento no verificado para \`${short(state.sha)}\`: entorno eliminado (ADR-072).`,
        "",
        ...state.failures.map((failure) => `- ${failure}`),
      );
      break;
    case "evicted":
      lines.push(
        `⏸️ Parado por el límite de entornos (\`${short(state.sha)}\`). Se volverá a crear con el próximo push (ADR-069).`,
      );
      break;
    case "closed":
      lines.push("🗑️ PR cerrado: entorno eliminado.");
      break;
    case "ineligible":
      lines.push(
        state.reason === "fork"
          ? "Sin entorno de prueba: la rama no está en este repositorio (ADR-037)."
          : `Sin entorno de prueba: el autor \`${state.author}\` no está en la lista de autores permitidos (ADR-070).`,
      );
      break;
  }
  return `${lines.join("\n")}\n`;
}

function truncate(text: string, max: number): string {
  const clean = text.replaceAll("```", "'''").trim();
  return clean.length <= max ? clean : `…${clean.slice(clean.length - max)}`;
}

/** Finds the preview URL in a comment body, for the automatic check of C5. */
export function previewUrlFrom(body: string): string | null {
  if (!body.startsWith(COMMENT_MARKER)) return null;
  return /\*\*(http:\/\/localhost:\d+)\*\*/.exec(body)?.[1] ?? null;
}
