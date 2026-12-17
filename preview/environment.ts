// Creates and removes a pull request's preview environment (ADR-064 to ADR-068):
// an internal network with the portal and its own PostgreSQL 18, plus a forwarder that
// publishes it on 127.0.0.1 of the Mac. Nothing of the Mac reaches the containers.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { hashPassword } from "../lib/auth/password.ts";
import type { PreviewConfig } from "./config.ts";
import { Podman, PodmanError } from "./podman.ts";
import { foreignResolvedUrls, portFor } from "./policy.ts";

const execFileAsync = promisify(execFile);
const LABEL = "fabrica.preview.pr";

export const names = (pr: number) => ({
  network: `fabrica-pr-${pr}`,
  db: `fabrica-pr-${pr}-db`,
  app: `fabrica-pr-${pr}-app`,
  forwarder: `fabrica-pr-${pr}-fwd`,
  image: `localhost/fabrica-pr-${pr}`,
});

export class DeployError extends Error {
  readonly phase: string;
  readonly detail: string;

  constructor(phase: string, detail: string) {
    super(`${phase}: ${detail}`);
    this.phase = phase;
    this.detail = detail;
  }
}

/** Seeds the clean database (ADR-065): the owner with the preview password, and examples. */
const SEED_SQL = `
insert into users (email, password_hash) values (:'email', :'hash');
insert into projects (name, description)
  values ('Proyecto de ejemplo', 'Creado para el entorno de prueba') returning id as project_id \\gset
insert into requests (project_id, kind, title, body) values
  (:'project_id', 'new_project', 'Proyecto de ejemplo', 'Creado para el entorno de prueba'),
  (:'project_id', 'change', 'Petición de ejemplo', 'Creada para el entorno de prueba');
`;

export class Environments {
  readonly podman: Podman;
  private readonly config: PreviewConfig;

  constructor(config: PreviewConfig) {
    this.config = config;
    this.podman = new Podman(config.machine);
  }

  url(pr: number): string {
    return `http://localhost:${portFor(pr, this.config.portBase)}`;
  }

  /** Pull requests with a complete, running environment. */
  async running(): Promise<Set<number>> {
    const out = await this.podman.run(["ps", "--filter", `label=${LABEL}`, "--format", "json"]);
    const containers = JSON.parse(out || "[]") as Array<{ Names: string[]; Labels: Record<string, string> }>;
    const byPr = new Map<number, Set<string>>();
    for (const container of containers) {
      const pr = Number(container.Labels[LABEL]);
      if (!byPr.has(pr)) byPr.set(pr, new Set());
      byPr.get(pr)?.add(container.Names[0]);
    }
    const complete = new Set<number>();
    for (const [pr, running] of byPr) {
      const n = names(pr);
      if (running.has(n.db) && running.has(n.app) && running.has(n.forwarder)) complete.add(pr);
    }
    return complete;
  }

  /** Every pull request that has any leftover container or network, running or not. */
  async present(): Promise<Set<number>> {
    const out = await this.podman.run(["ps", "-a", "--filter", `label=${LABEL}`, "--format", "json"]);
    const containers = JSON.parse(out || "[]") as Array<{ Labels: Record<string, string> }>;
    return new Set(containers.map((container) => Number(container.Labels[LABEL])));
  }

  async destroy(pr: number): Promise<void> {
    const n = names(pr);
    await this.destroyContainers(pr);
    await this.podman.succeeds(["image", "rm", "-f", n.image]);
    await this.prune();
    await rm(this.sourceDir(pr), { recursive: true, force: true });
  }

  private sourceDir(pr: number): string {
    return path.join(this.config.dataDir, "src", `pr-${pr}`);
  }

  /** Downloads the pull request's tree at sha (public repository: no token) without .git. */
  private async fetchSource(pr: number, sha: string): Promise<string> {
    const gitDir = path.join(this.config.dataDir, "git");
    const git = (args: string[]) =>
      execFileAsync("git", ["-c", "credential.helper=", "-C", gitDir, ...args], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        maxBuffer: 64 * 1024 * 1024,
      });
    await mkdir(gitDir, { recursive: true });
    await git(["init", "-q", "--bare"]);
    await git([
      "fetch",
      "-q",
      "--depth",
      "1",
      "--no-tags",
      `https://github.com/${this.config.fullName}.git`,
      `+refs/pull/${pr}/head:refs/preview/pr-${pr}`,
    ]);
    const { stdout } = await git(["rev-parse", `refs/preview/pr-${pr}`]);
    if (stdout.trim() !== sha) throw new DeployError("código", `el PR avanzó a ${stdout.trim().slice(0, 7)}`);
    const dir = this.sourceDir(pr);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await execFileAsync("sh", ["-c", 'git -C "$1" archive "$2" | tar -x -C "$3"', "sh", gitDir, sha, dir], {
      maxBuffer: 64 * 1024 * 1024,
    });
    return dir;
  }

  private async ensureForwarderImage(): Promise<string> {
    const tag = "localhost/fabrica-preview-forwarder";
    if (await this.podman.succeeds(["image", "exists", tag])) return tag;
    await this.podman.run([
      "build",
      "-q",
      "--build-arg",
      `ALPINE_IMAGE=${this.config.images.alpine}`,
      "-f",
      path.join(this.config.root, "preview/forwarder.Containerfile"),
      "-t",
      tag,
      path.join(this.config.root, "preview"),
    ]);
    return tag;
  }

  /** Creates (or recreates) the environment of a pull request at sha. */
  async deploy(pr: number, sha: string, owner: { email: string; password: string }): Promise<string> {
    const n = names(pr);
    const port = portFor(pr, this.config.portBase);
    const labels = ["--label", `${LABEL}=${pr}`, "--label", `fabrica.preview.sha=${sha}`];
    const step = async <T>(phase: string, action: () => Promise<T>): Promise<T> => {
      try {
        return await action();
      } catch (error) {
        if (error instanceof DeployError) throw error;
        const detail = error instanceof PodmanError ? error.output : String(error);
        throw new DeployError(phase, detail.split("\n").slice(-25).join("\n"));
      }
    };

    const source = await step("código", () => this.fetchSource(pr, sha));
    await step("dependencias", async () => {
      const offending = foreignResolvedUrls(JSON.parse(await readFile(path.join(source, "package-lock.json"), "utf8")));
      if (offending.length > 0) {
        throw new DeployError("dependencias", `paquetes fuera del registro de npm:\n${offending.join("\n")}`);
      }
    });
    await step("construcción", () =>
      this.podman.run([
        "build",
        "--memory",
        this.config.memory.build,
        "--build-arg",
        `NODE_IMAGE=${this.config.images.node}`,
        "-f",
        path.join(this.config.root, "preview/app.Containerfile"),
        "-t",
        n.image,
        source,
      ]),
    );
    const forwarderImage = await step("reenvío", () => this.ensureForwarderImage());

    await this.destroyContainers(pr);
    await this.prune();
    const dbPassword = randomBytes(24).toString("base64url");
    const pgEnv = ["-e", `PGHOST=${n.db}`, "-e", "PGUSER=fabrica_portal", "-e", "PGDATABASE=fabrica_portal"];
    await step("base de datos", async () => {
      await this.podman.run(["network", "create", "--internal", ...labels, n.network]);
      await this.podman.run([
        "run",
        "-d",
        "--name",
        n.db,
        ...labels,
        "--network",
        n.network,
        "--memory",
        this.config.memory.db,
        "-e",
        "POSTGRES_USER=fabrica_portal",
        "-e",
        "POSTGRES_DB=fabrica_portal",
        "-e",
        `POSTGRES_PASSWORD=${dbPassword}`,
        this.config.images.postgres,
      ]);
      await this.waitFor(
        () => this.podman.succeeds(["exec", n.db, "pg_isready", "-U", "fabrica_portal", "-d", "fabrica_portal"]),
        60,
      );
      // The official image restarts the server once after initdb; wait until it is stable.
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await this.waitFor(
        () => this.podman.succeeds(["exec", n.db, "pg_isready", "-U", "fabrica_portal", "-d", "fabrica_portal"]),
        60,
      );
    });
    await step("migraciones", () =>
      this.podman.run([
        "run",
        "--rm",
        "--network",
        n.network,
        "--memory",
        this.config.memory.app,
        ...pgEnv,
        "-e",
        `PGPASSWORD=${dbPassword}`,
        n.image,
        "node",
        "scripts/db/migrate.ts",
      ]),
    );
    await step("datos de prueba", async () => {
      const hash = await hashPassword(owner.password);
      await this.podman.run(
        [
          "exec",
          "-i",
          n.db,
          "psql",
          "-X",
          "-q",
          "-U",
          "fabrica_portal",
          "-d",
          "fabrica_portal",
          "-v",
          "ON_ERROR_STOP=1",
          "-v",
          `email=${owner.email}`,
          "-v",
          `hash=${hash}`,
          "-f",
          "-",
        ],
        { input: SEED_SQL },
      );
    });
    await step("portal", async () => {
      await this.podman.run([
        "run",
        "-d",
        "--name",
        n.app,
        ...labels,
        "--network",
        n.network,
        "--memory",
        this.config.memory.app,
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--pids-limit",
        "256",
        ...pgEnv,
        "-e",
        `PGPASSWORD=${dbPassword}`,
        "-e",
        "NODE_ENV=production",
        // The previews always use the simulated analyst: no key enters a container (ADR-088).
        "-e",
        "ANALYST_PROVIDER=simulated",
        n.image,
      ]);
      await this.podman.run([
        "run",
        "-d",
        "--name",
        n.forwarder,
        ...labels,
        "--network",
        `podman,${n.network}`,
        "-p",
        `127.0.0.1:${port}:${port}`,
        "--memory",
        this.config.memory.forwarder,
        "--read-only",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        forwarderImage,
        `TCP-LISTEN:${port},fork,reuseaddr`,
        `TCP:${n.app}:3000`,
      ]);
      const answered = await this.waitFor(async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/login`, { redirect: "manual" });
          return response.status === 200;
        } catch {
          return false;
        }
      }, 90);
      if (!answered) {
        const logs = await this.podman.run(["logs", "--tail", "25", n.app]).catch(() => "");
        throw new DeployError("portal", `no respondió en ${port}\n${logs}`);
      }
    });
    await rm(source, { recursive: true, force: true });
    return this.url(pr);
  }

  /**
   * The machine only holds preview environments (ADR-066), so anything unused is a leftover:
   * intermediate build layers, the image a rebuild left untagged, and data volumes of
   * removed databases.
   */
  private async prune(): Promise<void> {
    await this.podman.succeeds(["image", "prune", "-f"]);
    await this.podman.succeeds(["volume", "prune", "-f"]);
  }

  private async destroyContainers(pr: number): Promise<void> {
    const n = names(pr);
    // -v also removes the anonymous volume where the PostgreSQL image keeps its data.
    await this.podman.succeeds(["rm", "-f", "-v", "-t", "5", n.forwarder, n.app, n.db]);
    await this.podman.succeeds(["network", "rm", "-f", n.network]);
  }

  private async waitFor(test: () => Promise<boolean>, seconds: number): Promise<boolean> {
    for (let i = 0; i < seconds; i++) {
      if (await test()) return true;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return false;
  }
}
