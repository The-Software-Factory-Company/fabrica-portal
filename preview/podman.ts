// Thin wrapper over the podman CLI. Every call targets the dedicated machine (ADR-066)
// with --connection, and arguments go as an array: no shell is involved.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class PodmanError extends Error {
  readonly output: string;

  constructor(message: string, output: string) {
    super(message);
    this.output = output;
  }
}

export class Podman {
  private readonly connection: string;

  constructor(connection: string) {
    this.connection = connection;
  }

  private args(args: readonly string[]): string[] {
    return ["--connection", this.connection, ...args];
  }

  /** Runs podman and returns stdout. Throws PodmanError with stderr on failure. */
  async run(args: readonly string[], options: { input?: string; timeoutMs?: number } = {}): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn("podman", this.args(args), { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 15 * 60_000);
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new PodmanError(`podman ${args[0]}: ${error.message}`, stderr));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new PodmanError(`podman ${args[0]} terminó con código ${code}`, `${stderr}\n${stdout}`.trim()));
      });
      child.stdin.end(options.input ?? "");
    });
  }

  /** Like run, but returns false instead of throwing. */
  async succeeds(args: readonly string[]): Promise<boolean> {
    try {
      await this.run(args, { timeoutMs: 60_000 });
      return true;
    } catch {
      return false;
    }
  }

  /** Streams stdout to a callback (used to scan a container's filesystem). */
  stream(args: readonly string[], onChunk: (chunk: Buffer) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn("podman", this.args(args), { stdio: ["ignore", "pipe", "pipe"] });
      let stderr = "";
      child.stdout.on("data", onChunk);
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new PodmanError(`podman ${args[0]}`, stderr))));
    });
  }
}

/** podman machine commands do not take --connection. */
export async function machineInfo(name: string): Promise<{ running: boolean; memoryMiB: number }> {
  const { stdout } = await execFileAsync("podman", ["machine", "inspect", name]);
  const [info] = JSON.parse(stdout) as Array<{ State: string; Resources: { Memory: number } }>;
  return { running: info.State === "running", memoryMiB: info.Resources.Memory };
}

/**
 * Host folders shared into the machine, seen from inside the VM (virtiofs or 9p mounts).
 * `podman machine inspect` does not report mounts, so this is the reliable source.
 */
export async function machineSharedFolders(name: string): Promise<string[]> {
  const { stdout } = await execFileAsync("podman", [
    "machine",
    "ssh",
    name,
    "findmnt -n -l -o TARGET -t virtiofs,9p || true",
  ]);
  return stdout.split("\n").filter((line) => line.trim().length > 0);
}

export async function startMachine(name: string): Promise<void> {
  await execFileAsync("podman", ["machine", "start", name], { timeout: 5 * 60_000 });
}
