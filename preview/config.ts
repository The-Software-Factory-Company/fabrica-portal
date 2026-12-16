// Settings of the preview poller, read from fabrica.config.json (organization and
// repository names live only there).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export interface PreviewConfig {
  root: string;
  organization: string;
  repository: string;
  /** "owner/name". */
  fullName: string;
  mainBranch: string;
  machine: string;
  allowedAuthors: string[];
  maxEnvironments: number;
  pollIntervalSeconds: number;
  portBase: number;
  keychainAccount: string;
  keychainToken: string;
  /** Fixed test email of the owner account in every environment (ADR-078). */
  ownerEmail: string;
  keychainOwnerPassword: string;
  secretsNeverInContainers: string[];
  images: { node: string; postgres: string; alpine: string };
  memory: { app: string; db: string; forwarder: string; build: string };
  /** Where the poller keeps its state and the pull request sources. */
  dataDir: string;
  /** Where the isolation logs go (the factory's registros folder). */
  logsDir: string;
}

export function loadConfig(root = path.resolve(import.meta.dirname, "..")): PreviewConfig {
  const raw = JSON.parse(readFileSync(path.join(root, "fabrica.config.json"), "utf8"));
  const preview = raw.preview;
  const config: PreviewConfig = {
    root,
    organization: raw.organization,
    repository: raw.repository,
    fullName: `${raw.organization}/${raw.repository}`,
    mainBranch: raw.main_branch,
    machine: preview.machine,
    allowedAuthors: preview.allowed_authors,
    maxEnvironments: preview.max_environments,
    pollIntervalSeconds: preview.poll_interval_seconds,
    portBase: preview.port_base,
    keychainAccount: raw.keychain.account,
    keychainToken: preview.keychain_token,
    ownerEmail: preview.owner_email,
    keychainOwnerPassword: preview.keychain_owner_password,
    secretsNeverInContainers: preview.secrets_never_in_containers,
    images: preview.images,
    memory: preview.memory,
    dataDir: process.env.FABRICA_PREVIEW_DATA ?? path.join(homedir(), "Library/Application Support/fabrica-preview"),
    logsDir: process.env.FABRICA_REGISTROS ?? path.join(homedir(), "software-factory/registros"),
  };
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined || value === null) throw new Error(`fabrica.config.json: falta ${key}`);
  }
  return config;
}
