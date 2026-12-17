// Static checks of where the analyst's code may reach. ADR-086: only the adapters in
// lib/analyst/providers/ import a model provider's SDK. ADR-085 and C7: the adapters do
// not touch the database, the file system, processes or the environment, so all they can
// do is turn the context they are given into text.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const SOURCE_DIRS = ["app", "lib", "db", "preview", "scripts", "tests"];
const PROVIDERS_DIR = "lib/analyst/providers/";
const PROVIDER_SDKS =
  /from\s+["'](@anthropic-ai\/[^"']+|openai|@google\/genai|@google\/generative-ai|@mistralai\/[^"']+|cohere-ai|ollama)["']/;
const FORBIDDEN_IN_ADAPTERS =
  /from\s+["'](kysely|pg|node:fs|fs|node:child_process|child_process|node:net|next\/[^"']+|[^"']*\/db\/[^"']*|[^"']*\/data\/[^"']*|[^"']*\/auth\/[^"']*)["']|process\.env/;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|mts|js|mjs)$/.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
}

const files = SOURCE_DIRS.flatMap(sourceFiles).filter((file) => file !== "tests/boundaries.test.ts");

describe("analyst boundaries", () => {
  it("finds the source files", () => {
    expect(files).toContain("lib/analyst/conversation.ts");
    expect(files).toContain("lib/analyst/providers/simulated.ts");
  });

  it("imports a provider SDK only from the adapters (ADR-086)", () => {
    const offenders = files.filter(
      (file) => !file.startsWith(PROVIDERS_DIR) && PROVIDER_SDKS.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps the adapters away from the database, files, processes and the environment (ADR-085, C7)", () => {
    const offenders = files.filter(
      (file) =>
        file.startsWith(PROVIDERS_DIR) &&
        file !== `${PROVIDERS_DIR}index.ts` &&
        FORBIDDEN_IN_ADAPTERS.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
