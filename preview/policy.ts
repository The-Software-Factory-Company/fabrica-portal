// Decisions of the preview poller, as pure functions so that the CI can test them.
// Which pull requests get an environment (ADR-037, ADR-070), what to deploy or remove,
// and which environment is stopped when the limit is reached (ADR-069).

export interface PullRequest {
  number: number;
  headSha: string;
  /** "owner/name" of the repository the head branch lives in; null if it was deleted. */
  headRepo: string | null;
  author: string;
}

export type Ineligibility = "fork" | "author";

export interface PolicyConfig {
  /** "owner/name" of the portal repository. */
  repository: string;
  allowedAuthors: readonly string[];
  maxEnvironments: number;
}

/** Why a pull request gets no environment, or null if it gets one. */
export function ineligibility(pr: PullRequest, config: PolicyConfig): Ineligibility | null {
  if (pr.headRepo === null || pr.headRepo.toLowerCase() !== config.repository.toLowerCase()) return "fork";
  const author = pr.author.toLowerCase();
  if (!config.allowedAuthors.some((allowed) => allowed.toLowerCase() === author)) return "author";
  return null;
}

/** What the poller remembers about each pull request between cycles. */
export type RecordStatus = "ready" | "failed" | "evicted" | "ineligible";

export interface PrRecord {
  sha: string;
  status: RecordStatus;
  /** When the current sha was deployed (ms since epoch); used to pick what to stop. */
  deployedAt: number;
  commentId?: number;
  reason?: Ineligibility;
}

export type Action =
  | { kind: "destroy"; pr: number; why: "closed" | "ineligible" }
  | { kind: "evict"; pr: number }
  | { kind: "deploy"; pr: PullRequest }
  | { kind: "mark-ineligible"; pr: PullRequest; reason: Ineligibility };

/**
 * Plans one cycle.
 * - openPrs: the open pull requests now.
 * - records: what the poller remembers, by pull request number.
 * - running: pull requests whose environment is running now.
 * Removals come first, then evictions, then deployments, so the limit is never exceeded.
 */
export function plan(
  openPrs: readonly PullRequest[],
  records: ReadonlyMap<number, PrRecord>,
  running: ReadonlySet<number>,
  config: PolicyConfig,
): Action[] {
  const actions: Action[] = [];
  const open = new Map(openPrs.map((pr) => [pr.number, pr]));
  const live = new Set(running);

  // Environments whose pull request was closed or is no longer eligible.
  for (const number of [...live].sort((a, b) => a - b)) {
    const pr = open.get(number);
    if (!pr) {
      actions.push({ kind: "destroy", pr: number, why: "closed" });
      live.delete(number);
    } else if (ineligibility(pr, config) !== null) {
      actions.push({ kind: "destroy", pr: number, why: "ineligible" });
      live.delete(number);
    }
  }

  const toDeploy: PullRequest[] = [];
  for (const pr of [...open.values()].sort((a, b) => a.number - b.number)) {
    const reason = ineligibility(pr, config);
    const record = records.get(pr.number);
    if (reason !== null) {
      if (record?.status !== "ineligible" || record.sha !== pr.headSha || record.reason !== reason) {
        actions.push({ kind: "mark-ineligible", pr, reason });
      }
      continue;
    }
    const sameSha = record?.sha === pr.headSha;
    // A failed or evicted sha waits for the next push; a ready one only needs its containers.
    if (sameSha && (record?.status === "failed" || record?.status === "evicted")) continue;
    if (sameSha && record?.status === "ready" && live.has(pr.number)) continue;
    toDeploy.push(pr);
  }

  // Make room: stop the environments whose pull request has gone longest without a push.
  const deployedAt = (number: number) => records.get(number)?.deployedAt ?? 0;
  for (const pr of toDeploy) {
    const occupiesSlot = live.has(pr.number);
    if (!occupiesSlot) {
      while (live.size >= config.maxEnvironments) {
        const candidates = [...live].filter((number) => !toDeploy.some((d) => d.number === number));
        if (candidates.length === 0) break;
        const oldest = candidates.sort((a, b) => deployedAt(a) - deployedAt(b) || a - b)[0];
        actions.push({ kind: "evict", pr: oldest });
        live.delete(oldest);
      }
      if (live.size >= config.maxEnvironments) continue; // every slot is being redeployed now
    }
    actions.push({ kind: "deploy", pr });
    live.add(pr.number);
  }
  return actions;
}

/** The local port of a pull request's environment: fixed and easy to read (41006 for #6). */
export function portFor(prNumber: number, portBase: number): number {
  const port = portBase + prNumber;
  if (!Number.isInteger(port) || port > 65535) throw new Error(`No port for pull request ${prNumber}`);
  return port;
}

/**
 * Lockfile check before installing dependencies (ADR-068): npm downloads every package
 * from its "resolved" URL, so a pull request could point one at a local service of the
 * Mac. Only the public npm registry over HTTPS is allowed. Returns the offending entries.
 */
export function foreignResolvedUrls(lockfile: unknown): string[] {
  const packages = (lockfile as { packages?: Record<string, { resolved?: unknown }> })?.packages;
  if (!packages || typeof packages !== "object") return ["package-lock.json sin «packages»"];
  const offending: string[] = [];
  for (const [name, entry] of Object.entries(packages)) {
    if (name === "" || entry?.resolved === undefined) continue;
    if (typeof entry.resolved !== "string" || !entry.resolved.startsWith("https://registry.npmjs.org/")) {
      offending.push(`${name}: ${String(entry.resolved)}`);
    }
  }
  return offending;
}
