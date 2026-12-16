import { describe, expect, test } from "vitest";
import {
  foreignResolvedUrls,
  ineligibility,
  type PolicyConfig,
  type PrRecord,
  type PullRequest,
  plan,
  portFor,
} from "../../preview/policy.ts";

const config: PolicyConfig = { repository: "Org/portal", allowedAuthors: ["owner"], maxEnvironments: 3 };
const pr = (number: number, overrides: Partial<PullRequest> = {}): PullRequest => ({
  number,
  headSha: `sha${number}`,
  headRepo: "Org/portal",
  author: "owner",
  ...overrides,
});
const ready = (number: number, deployedAt: number): [number, PrRecord] => [
  number,
  { sha: `sha${number}`, status: "ready", deployedAt },
];

describe("who gets an environment (ADR-037, ADR-070)", () => {
  test("a branch of the repository by an allowed author is eligible", () => {
    expect(ineligibility(pr(1), config)).toBeNull();
  });

  test("names are compared without case", () => {
    expect(ineligibility(pr(1, { headRepo: "org/PORTAL", author: "Owner" }), config)).toBeNull();
  });

  test("a fork never gets an environment, whoever the author is", () => {
    expect(ineligibility(pr(1, { headRepo: "someone/portal" }), config)).toBe("fork");
  });

  test("a deleted head repository counts as a fork", () => {
    expect(ineligibility(pr(1, { headRepo: null }), config)).toBe("fork");
  });

  test("an author outside the list gets no environment", () => {
    expect(ineligibility(pr(1, { author: "stranger" }), config)).toBe("author");
  });

  test("ineligible pull requests are never deployed, only marked once", () => {
    const fork = pr(1, { headRepo: "someone/portal" });
    const stranger = pr(2, { author: "stranger" });
    const actions = plan([fork, stranger], new Map(), new Set(), config);
    expect(actions.filter((action) => action.kind === "deploy")).toEqual([]);
    expect(actions).toEqual([
      { kind: "mark-ineligible", pr: fork, reason: "fork" },
      { kind: "mark-ineligible", pr: stranger, reason: "author" },
    ]);
    const records = new Map<number, PrRecord>([
      [1, { sha: "sha1", status: "ineligible", deployedAt: 0, reason: "fork" }],
      [2, { sha: "sha2", status: "ineligible", deployedAt: 0, reason: "author" }],
    ]);
    expect(plan([fork, stranger], records, new Set(), config)).toEqual([]);
  });

  test("a running environment whose pull request became ineligible is removed", () => {
    const actions = plan([pr(4, { author: "stranger" })], new Map([ready(4, 1)]), new Set([4]), config);
    expect(actions[0]).toEqual({ kind: "destroy", pr: 4, why: "ineligible" });
  });
});

describe("what each cycle does (ADR-057)", () => {
  test("a new pull request is deployed", () => {
    expect(plan([pr(1)], new Map(), new Set(), config)).toEqual([{ kind: "deploy", pr: pr(1) }]);
  });

  test("an up-to-date running environment is left alone", () => {
    expect(plan([pr(1)], new Map([ready(1, 1)]), new Set([1]), config)).toEqual([]);
  });

  test("a new push redeploys", () => {
    const pushed = pr(1, { headSha: "new" });
    expect(plan([pushed], new Map([ready(1, 1)]), new Set([1]), config)).toEqual([{ kind: "deploy", pr: pushed }]);
  });

  test("a ready environment whose containers are gone is recreated", () => {
    expect(plan([pr(1)], new Map([ready(1, 1)]), new Set(), config)).toEqual([{ kind: "deploy", pr: pr(1) }]);
  });

  test("a failed sha is not retried until the next push", () => {
    const records = new Map<number, PrRecord>([[1, { sha: "sha1", status: "failed", deployedAt: 1 }]]);
    expect(plan([pr(1)], records, new Set(), config)).toEqual([]);
    expect(plan([pr(1, { headSha: "fix" })], records, new Set(), config)).toHaveLength(1);
  });

  test("the environment of a closed pull request is removed", () => {
    expect(plan([], new Map([ready(7, 1)]), new Set([7]), config)).toEqual([{ kind: "destroy", pr: 7, why: "closed" }]);
  });
});

describe("limit of environments (ADR-069)", () => {
  test("with the limit reached, the one longest without a push is stopped first", () => {
    const records = new Map([ready(1, 300), ready(2, 100), ready(3, 200)]);
    const actions = plan([pr(1), pr(2), pr(3), pr(4)], records, new Set([1, 2, 3]), config);
    expect(actions).toEqual([
      { kind: "evict", pr: 2 },
      { kind: "deploy", pr: pr(4) },
    ]);
  });

  test("an evicted environment waits for its next push", () => {
    const records = new Map<number, PrRecord>([
      ready(1, 300),
      ready(3, 200),
      ready(4, 400),
      [2, { sha: "sha2", status: "evicted", deployedAt: 100 }],
    ]);
    expect(plan([pr(1), pr(2), pr(3), pr(4)], records, new Set([1, 3, 4]), config)).toEqual([]);
  });

  test("a redeploy keeps its own slot and stops nobody", () => {
    const records = new Map([ready(1, 300), ready(2, 100), ready(3, 200)]);
    const pushed = pr(2, { headSha: "new" });
    expect(plan([pr(1), pushed, pr(3)], records, new Set([1, 2, 3]), config)).toEqual([{ kind: "deploy", pr: pushed }]);
  });

  test("never more running environments than the limit", () => {
    const prs = [1, 2, 3, 4, 5, 6].map((number) => pr(number));
    const actions = plan(prs, new Map(), new Set(), config);
    expect(actions.filter((action) => action.kind === "deploy")).toHaveLength(3);
  });

  test("removals free slots before anything is stopped", () => {
    const records = new Map([ready(1, 100), ready(2, 200), ready(3, 300)]);
    const actions = plan([pr(2), pr(3), pr(4)], records, new Set([1, 2, 3]), config);
    expect(actions).toEqual([
      { kind: "destroy", pr: 1, why: "closed" },
      { kind: "deploy", pr: pr(4) },
    ]);
  });
});

describe("ports and lockfile", () => {
  test("each pull request has a fixed port", () => {
    expect(portFor(6, 41000)).toBe(41006);
    expect(() => portFor(30000, 41000)).toThrow();
  });

  test("only packages from the public npm registry are accepted (ADR-068)", () => {
    const lockfile = {
      packages: {
        "": { name: "portal" },
        "node_modules/kysely": { resolved: "https://registry.npmjs.org/kysely/-/kysely-0.29.9.tgz" },
        "node_modules/local": { resolved: "http://host.containers.internal:5432/x.tgz" },
        "node_modules/git": { resolved: "git+ssh://git@github.com/a/b.git" },
        "node_modules/linked": { link: true },
      },
    };
    expect(foreignResolvedUrls(lockfile)).toEqual([
      "node_modules/local: http://host.containers.internal:5432/x.tgz",
      "node_modules/git: git+ssh://git@github.com/a/b.git",
    ]);
    expect(foreignResolvedUrls({})).toHaveLength(1);
  });
});
