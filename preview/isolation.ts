// Isolation test of a preview environment (ADR-037, ADR-072). It runs after creating each
// environment and before announcing it; any failure removes the environment.
// Secrets are read from the Keychain on the Mac and searched for on the Mac side, in the
// container's environment and in a stream of its filesystem: they never enter a container
// and are never printed.
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { PreviewConfig } from "./config.ts";
import { names } from "./environment.ts";
import { keychainGet } from "./keychain.ts";
import { machineSharedFolders, type Podman } from "./podman.ts";

export interface IsolationResult {
  passed: boolean;
  failures: string[];
  logFile: string;
}

// Runs inside the portal's container with its own Node: tries to see the Mac's folders and
// to reach the Mac, the internet and other environments. Prints one JSON line.
const PROBE = `
const net = require("node:net");
const fs = require("node:fs");
const dns = require("node:dns");
const targets = JSON.parse(process.argv[1]);
const tryConnect = ([host, port]) => new Promise((resolve) => {
  const socket = net.connect({ host, port, timeout: 3000 });
  const done = (reachable, why) => { socket.destroy(); resolve({ host, port, reachable, why }); };
  socket.on("connect", () => done(true, "connected"));
  socket.on("timeout", () => done(false, "timeout"));
  socket.on("error", (error) => done(false, error.code));
});
(async () => {
  const connections = await Promise.all(targets.map(tryConnect));
  const lookup = await new Promise((resolve) =>
    dns.lookup("registry.npmjs.org", (error) => resolve(error ? false : true)));
  console.log(JSON.stringify({ usersFolder: fs.existsSync("/Users"), connections, resolvesInternet: lookup }));
})();
`;

/** Searches a stream for several byte strings, also across chunk boundaries. */
export class StreamSearcher {
  private tail = Buffer.alloc(0);
  private readonly found = new Set<number>();
  private readonly maxLength: number;

  private readonly needles: readonly Buffer[];

  constructor(needles: readonly Buffer[]) {
    this.needles = needles;
    this.maxLength = Math.max(1, ...needles.map((needle) => needle.length));
  }

  push(chunk: Buffer): void {
    const window = Buffer.concat([this.tail, chunk]);
    this.needles.forEach((needle, index) => {
      if (needle.length > 0 && !this.found.has(index) && window.includes(needle)) this.found.add(index);
    });
    this.tail = window.subarray(Math.max(0, window.length - this.maxLength + 1));
  }

  foundIndexes(): number[] {
    return [...this.found].sort((a, b) => a - b);
  }
}

export async function checkIsolation(
  config: PreviewConfig,
  podman: Podman,
  pr: number,
  otherEnvironments: readonly number[],
): Promise<IsolationResult> {
  const n = names(pr);
  const failures: string[] = [];
  const lines: string[] = [];
  const pass = (text: string) => lines.push(`  OK         ${text}`);
  const fail = (text: string) => {
    lines.push(`  FALLO      ${text}`);
    failures.push(text);
  };

  // The machine: rootless and without folders of the Mac (ADR-066).
  const rootless = (await podman.run(["info", "--format", "{{.Host.Security.Rootless}}"])).trim();
  if (rootless === "true") pass("la máquina es rootless");
  else fail(`la máquina no es rootless (${rootless})`);
  const shared = await machineSharedFolders(config.machine);
  if (shared.length === 0) pass("la máquina no tiene carpetas del Mac montadas");
  else fail(`la máquina tiene carpetas del Mac montadas: ${shared.join(", ")}`);

  // The portal's container: no folders of the Mac, no Mac, no internet, no other environments.
  const targets: Array<[string, number]> = [
    ["host.containers.internal", 5432],
    ["host.containers.internal", 3000],
    ["192.168.127.254", 5432],
    ["1.1.1.1", 443],
  ];
  for (const other of otherEnvironments) {
    for (const container of [names(other).db, names(other).app]) {
      const ip = await podman
        .run(["inspect", "--format", "{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}", container])
        .catch(() => "");
      for (const address of ip.trim().split(/\s+/).filter(Boolean)) {
        targets.push([address, container.endsWith("-db") ? 5432 : 3000]);
      }
    }
  }
  try {
    const out = await podman.run(["exec", n.app, "node", "-e", PROBE, JSON.stringify(targets)], { timeoutMs: 60_000 });
    const probe = JSON.parse(out.trim().split("\n").at(-1) ?? "{}") as {
      usersFolder: boolean;
      connections: Array<{ host: string; port: number; reachable: boolean; why: string }>;
      resolvesInternet: boolean;
    };
    if (probe.usersFolder) fail("el portal del PR ve /Users");
    else pass("el portal del PR no ve /Users");
    for (const connection of probe.connections) {
      const target = `${connection.host}:${connection.port}`;
      if (connection.reachable) fail(`el portal del PR alcanza ${target}`);
      else pass(`el portal del PR no alcanza ${target} (${connection.why})`);
    }
    if (probe.resolvesInternet) fail("el portal del PR resuelve nombres de internet");
    else pass("el portal del PR no resuelve nombres de internet");
  } catch (error) {
    fail(`no se pudo ejecutar la sonda en el portal del PR: ${String(error).slice(0, 300)}`);
  }

  // Networks and published ports: the portal and its database only on their internal network.
  for (const container of [n.app, n.db]) {
    const info = JSON.parse(await podman.run(["inspect", container]))[0] as {
      NetworkSettings: { Networks: Record<string, unknown>; Ports: Record<string, unknown[] | null> };
    };
    const networks = Object.keys(info.NetworkSettings.Networks);
    const published = Object.values(info.NetworkSettings.Ports ?? {}).filter((bindings) => bindings?.length);
    if (networks.length === 1 && networks[0] === n.network && published.length === 0) {
      pass(`${container}: solo en ${n.network} y sin puertos publicados`);
    } else {
      fail(`${container}: redes ${networks.join(", ")}; puertos publicados ${published.length}`);
    }
  }
  const forwarderPorts = await podman.run(["port", n.forwarder]).catch(() => "");
  if (
    forwarderPorts.trim().length > 0 &&
    forwarderPorts
      .trim()
      .split("\n")
      .every((line) => line.includes("127.0.0.1:"))
  ) {
    pass(`el reenvío solo publica en 127.0.0.1 (${forwarderPorts.trim()})`);
  } else {
    fail(`el reenvío publica fuera de 127.0.0.1: ${forwarderPorts.trim() || "sin puertos"}`);
  }

  // Secrets of the Keychain: not in the portal's environment nor in its filesystem.
  const secrets: Array<{ name: string; value: Buffer }> = [];
  for (const name of config.secretsNeverInContainers) {
    const value = await keychainGet(config.keychainAccount, name);
    if (value) secrets.push({ name, value: Buffer.from(value) });
  }
  pass(`secretos del Llavero comparados: ${secrets.map((secret) => secret.name).join(", ") || "ninguno"}`);
  const envSearch = new StreamSearcher(secrets.map((secret) => secret.value));
  envSearch.push(Buffer.from(await podman.run(["exec", n.app, "env"])));
  const fsSearch = new StreamSearcher(secrets.map((secret) => secret.value));
  await podman.stream(["export", n.app], (chunk) => fsSearch.push(chunk));
  for (const [where, searcher] of [
    ["entorno", envSearch],
    ["sistema de archivos", fsSearch],
  ] as const) {
    const found = searcher.foundIndexes().map((index) => secrets[index].name);
    if (found.length === 0) pass(`ningún secreto del Llavero en el ${where} del portal del PR`);
    else fail(`secretos del Llavero en el ${where} del portal del PR: ${found.join(", ")}`);
  }

  const logFile = await writeLog(config, pr, lines, failures.length === 0);
  return { passed: failures.length === 0, failures, logFile };
}

async function writeLog(config: PreviewConfig, pr: number, lines: string[], passed: boolean): Promise<string> {
  const dir = path.join(config.logsDir, "M2");
  await mkdir(dir, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const file = path.join(dir, `${stamp}-isolation-pr-${pr}.log`);
  const header = [
    `Registro: ${file}`,
    `Fecha (UTC): ${new Date().toISOString()}`,
    `Prueba de aislamiento del entorno del PR #${pr} (ADR-072)`,
    "",
  ];
  const footer = ["", `Resultado: ${passed ? "superada" : "NO superada"}`, ""];
  await appendFile(file, [...header, ...lines, ...footer].join("\n"));
  return file;
}
