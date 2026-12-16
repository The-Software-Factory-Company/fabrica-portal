// Preview poller (ADR-057, ADR-071). Every 60 s it lists the open pull requests and
// creates, updates or removes their preview environments, one build at a time (ADR-067).
//
// Usage:
//   node preview/main.ts              loop (what launchd runs from the clone of main)
//   node preview/main.ts --once       a single cycle
//   node preview/main.ts --isolation <pr>   run the isolation test on an existing environment
//   node preview/main.ts --check <pr>       check C5: the link in the pull request works
//   node preview/main.ts --safari <pr>      log in with the real Safari (ADR-076)
//
// With FABRICA_PREVIEW_RUNNER=1 it follows origin/main of its own clone: when main moves,
// it updates the clone and exits so that launchd restarts it with the merged code.
import { execFile } from "node:child_process";
import { appendFile, mkdir, open, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { type CommentState, previewUrlFrom, renderComment } from "./comment.ts";
import { loadConfig, type PreviewConfig } from "./config.ts";
import { DeployError, Environments } from "./environment.ts";
import { GitHubClient } from "./github.ts";
import { checkIsolation } from "./isolation.ts";
import { keychainGet } from "./keychain.ts";
import { machineInfo, startMachine } from "./podman.ts";
import { type PrRecord, plan } from "./policy.ts";
import { safariLogin } from "./safari.ts";
import { smokeTest } from "./smoke.ts";
import { StateFile } from "./state.ts";

const execFileAsync = promisify(execFile);
const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function requireKey(config: PreviewConfig, service: string): Promise<string> {
  const value = await keychainGet(config.keychainAccount, service);
  if (!value) throw new Error(`Falta ${service} en el Llavero (cuenta ${config.keychainAccount})`);
  return value;
}

/** The owner's email, read from the main database through the local socket (ADR-065). */
async function ownerEmail(): Promise<string> {
  const { stdout: prefix } = await execFileAsync("brew", ["--prefix", "postgresql@18"]);
  const { stdout } = await execFileAsync(path.join(prefix.trim(), "bin/psql"), [
    "-X",
    "-A",
    "-t",
    "-h",
    "/tmp",
    "-d",
    "fabrica_portal",
    "-c",
    "select email from users order by created_at limit 1",
  ]);
  const email = stdout.trim();
  if (!email) throw new Error("No hay cuenta de propietario en la base principal (npm run owner:create)");
  return email;
}

/** In runner mode, true when origin/main moved and the clone was updated. */
async function runnerUpdated(config: PreviewConfig): Promise<boolean> {
  if (process.env.FABRICA_PREVIEW_RUNNER !== "1") return false;
  const git = (args: string[]) => execFileAsync("git", ["-c", "credential.helper=", "-C", config.root, ...args]);
  await git(["fetch", "-q", "origin", config.mainBranch]);
  const { stdout: head } = await git(["rev-parse", "HEAD"]);
  const { stdout: remote } = await git(["rev-parse", `origin/${config.mainBranch}`]);
  if (head.trim() === remote.trim()) return false;
  await git(["reset", "-q", "--hard", `origin/${config.mainBranch}`]);
  log(`main avanzó a ${remote.trim().slice(0, 7)}: se reinicia con el código fusionado`);
  return true;
}

export async function cycle(config: PreviewConfig, github: GitHubClient, environments: Environments): Promise<void> {
  const machine = await machineInfo(config.machine);
  if (!machine.running) {
    log(`arrancando la máquina ${config.machine}`);
    await startMachine(config.machine);
  }
  const state = new StateFile(path.join(config.dataDir, "state.json"));
  const records = await state.load();
  const { pulls } = await github.openPulls();
  const running = await environments.running();
  const actions = plan(pulls, records, running, {
    repository: config.fullName,
    allowedAuthors: config.allowedAuthors,
    maxEnvironments: config.maxEnvironments,
  });

  const comment = async (pr: number, body: CommentState) => {
    const record = records.get(pr);
    const id = await github.upsertComment(pr, renderComment(body), record?.commentId);
    if (record) record.commentId = id;
    return id;
  };

  for (const action of actions) {
    if (action.kind === "destroy") {
      log(`PR #${action.pr}: se elimina su entorno (${action.why})`);
      await environments.destroy(action.pr);
      if (action.why === "closed") {
        await comment(action.pr, { status: "closed" }).catch((error) => log(`comentario: ${error}`));
        records.delete(action.pr);
      }
    } else if (action.kind === "evict") {
      log(`PR #${action.pr}: se para por el límite de entornos`);
      await environments.destroy(action.pr);
      const record = records.get(action.pr);
      if (record) {
        record.status = "evicted";
        await comment(action.pr, { status: "evicted", sha: record.sha });
      }
    } else if (action.kind === "mark-ineligible") {
      log(`PR #${action.pr.number}: sin entorno (${action.reason})`);
      const previous = records.get(action.pr.number);
      records.set(action.pr.number, {
        sha: action.pr.headSha,
        status: "ineligible",
        deployedAt: 0,
        reason: action.reason,
        commentId: previous?.commentId,
      });
      await comment(action.pr.number, { status: "ineligible", reason: action.reason, author: action.pr.author });
    } else {
      const { number, headSha } = action.pr;
      const record: PrRecord = { ...records.get(number), sha: headSha, status: "failed", deployedAt: Date.now() };
      records.set(number, record);
      log(`PR #${number}: creando el entorno para ${headSha.slice(0, 7)}`);
      await comment(number, { status: "building", sha: headSha });
      await state.save(records);
      try {
        const owner = {
          email: await ownerEmail(),
          password: await requireKey(config, config.keychainOwnerPassword),
        };
        const url = await environments.deploy(number, headSha, owner);
        const smoke = await smokeTest(`http://127.0.0.1:${new URL(url).port}`, owner.email, owner.password);
        if (smoke) throw new DeployError("prueba de uso", smoke);
        const others = [...(await environments.running())].filter((other) => other !== number);
        const isolation = await checkIsolation(config, environments.podman, number, others);
        if (!isolation.passed) {
          log(`PR #${number}: aislamiento NO verificado (${isolation.logFile})`);
          await environments.destroy(number);
          await comment(number, { status: "isolation-failed", sha: headSha, failures: isolation.failures });
        } else {
          record.status = "ready";
          log(`PR #${number}: listo en ${url} (aislamiento: ${isolation.logFile})`);
          await comment(number, { status: "ready", sha: headSha, url });
        }
      } catch (error) {
        const phase = error instanceof DeployError ? error.phase : "sondeo";
        const detail = error instanceof DeployError ? error.detail : String(error);
        log(`PR #${number}: falló en ${phase}`);
        await environments.destroy(number);
        await comment(number, { status: "failed", sha: headSha, phase, detail });
      }
    }
    await state.save(records);
  }
  // Records of pull requests that are gone and had no environment.
  const openNumbers = new Set(pulls.map((pr) => pr.number));
  for (const pr of [...records.keys()]) if (!openNumbers.has(pr) && !running.has(pr)) records.delete(pr);
  await state.save(records);
}

async function writeCheckLog(
  config: PreviewConfig,
  kind: "c5" | "safari",
  pr: number,
  lines: string[],
  passed: boolean,
): Promise<string> {
  const dir = path.join(config.logsDir, "M2");
  await mkdir(dir, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const file = path.join(dir, `${stamp}-${kind}-pr-${pr}.log`);
  const header = [
    `Registro: ${file}`,
    `Fecha (UTC): ${new Date().toISOString()}`,
    kind === "c5" ? `C5: entorno de prueba del PR #${pr}` : `Entrada con Safari en el entorno del PR #${pr} (ADR-076)`,
    "",
  ];
  await appendFile(file, [...header, ...lines, "", `Resultado: ${passed ? "cumplido" : "NO cumplido"}`, ""].join("\n"));
  return file;
}

/** A lock file with the poller's pid. A lock left by a process that no longer exists is taken over. */
async function acquireLock(lockFile: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(lockFile, "wx");
      await handle.writeFile(String(process.pid));
      return handle;
    } catch {
      const pid = Number((await readFile(lockFile, "utf8").catch(() => "")).trim());
      let alive = false;
      try {
        if (pid > 0) {
          process.kill(pid, 0);
          alive = true;
        }
      } catch {
        alive = false;
      }
      if (alive) throw new Error(`Ya hay un sondeo en marcha (pid ${pid})`);
      await unlink(lockFile).catch(() => {});
    }
  }
  throw new Error(`No se pudo tomar el bloqueo ${lockFile}`);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const args = process.argv.slice(2);
  const environments = new Environments(config);

  if (args[0] === "--isolation") {
    const pr = Number(args[1]);
    const others = [...(await environments.running())].filter((other) => other !== pr);
    const result = await checkIsolation(config, environments.podman, pr, others);
    log(`aislamiento del PR #${pr}: ${result.passed ? "superado" : "NO superado"} (${result.logFile})`);
    for (const failure of result.failures) log(`  FALLO ${failure}`);
    process.exitCode = result.passed ? 0 : 1;
    return;
  }

  const github = new GitHubClient(config.fullName, () => requireKey(config, config.keychainToken));

  if (args[0] === "--check") {
    // Automatic check of C5: the link is in the pull request and the environment works.
    const pr = Number(args[1]);
    const lines: string[] = [];
    const found = await github.findComment(pr);
    const url = found ? previewUrlFrom(found.body) : null;
    lines.push(
      url ? `  OK         enlace en el comentario del PR #${pr}: ${url}` : `  FALLO      sin enlace en el PR #${pr}`,
    );
    let failure = url ? null : "sin enlace";
    if (url) {
      failure = await smokeTest(url, await ownerEmail(), await requireKey(config, config.keychainOwnerPassword));
      lines.push(failure ? `  FALLO      ${failure}` : "  OK         el entorno responde y deja entrar al propietario");
    }
    const file = await writeCheckLog(config, "c5", pr, lines, failure === null);
    log(`C5 del PR #${pr}: ${failure === null ? "cumplido" : "NO cumplido"} (${file})`);
    process.exitCode = failure === null ? 0 : 1;
    return;
  }

  if (args[0] === "--safari") {
    // Login in the real Safari, with the Secure session cookie on http://localhost (ADR-076).
    const pr = Number(args[1]);
    const found = await github.findComment(pr);
    const url = found ? previewUrlFrom(found.body) : null;
    const result = url
      ? await safariLogin(url, await ownerEmail(), await requireKey(config, config.keychainOwnerPassword))
      : { passed: false, lines: [`  FALLO      sin enlace en el PR #${pr}`] };
    const file = await writeCheckLog(config, "safari", pr, result.lines, result.passed);
    for (const line of result.lines) log(line.trim());
    log(`Safari en el PR #${pr}: ${result.passed ? "superada" : "NO superada"} (${file})`);
    process.exitCode = result.passed ? 0 : 1;
    return;
  }
  // One poller at a time: a lock file in the data folder.
  const lockFile = path.join(config.dataDir, "poller.lock");
  await execFileAsync("mkdir", ["-p", config.dataDir]);
  const lock = await acquireLock(lockFile);
  const release = async () => {
    await lock.close();
    await unlink(lockFile).catch(() => {});
  };
  process.on("SIGTERM", () => release().finally(() => process.exit(0)));
  process.on("SIGINT", () => release().finally(() => process.exit(0)));

  try {
    if (args[0] === "--once") {
      await cycle(config, github, environments);
      return;
    }
    log(`sondeo iniciado: ${config.fullName}, cada ${config.pollIntervalSeconds} s`);
    for (;;) {
      if (await runnerUpdated(config).catch(() => false)) return;
      try {
        await cycle(config, github, environments);
      } catch (error) {
        log(`ciclo con error: ${error instanceof Error ? error.message : String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, config.pollIntervalSeconds * 1000));
    }
  } finally {
    await release();
  }
}

if (import.meta.main) await main();
