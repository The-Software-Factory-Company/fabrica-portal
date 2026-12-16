// The few GitHub REST calls the poller makes, with its own token (ADR-063): list open pull
// requests (conditional request with ETag, ADR-057) and keep one comment per pull request.
import { COMMENT_MARKER } from "./comment.ts";
import type { PullRequest } from "./policy.ts";

const API = "https://api.github.com";

export class GitHubClient {
  private pullsEtag: string | null = null;
  private pullsCache: PullRequest[] = [];

  private readonly fullName: string;
  private readonly token: () => Promise<string>;

  constructor(fullName: string, token: () => Promise<string>) {
    this.fullName = fullName;
    this.token = token;
  }

  private async request(method: string, path: string, body?: unknown, etag?: string | null): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${await this.token()}`,
    };
    if (etag) headers["If-None-Match"] = etag;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  /** Open pull requests. A 304 (nothing changed) does not count against the rate limit. */
  async openPulls(): Promise<{ pulls: PullRequest[]; changed: boolean; pollInterval: number | null }> {
    const response = await this.request(
      "GET",
      `/repos/${this.fullName}/pulls?state=open&per_page=100`,
      undefined,
      this.pullsEtag,
    );
    const pollInterval = Number(response.headers.get("x-poll-interval")) || null;
    if (response.status === 304) return { pulls: this.pullsCache, changed: false, pollInterval };
    if (!response.ok) throw new Error(`GitHub: lista de PR, HTTP ${response.status}`);
    const data = (await response.json()) as Array<{
      number: number;
      head: { sha: string; repo: { full_name: string } | null };
      user: { login: string };
    }>;
    this.pullsCache = data.map((pr) => ({
      number: pr.number,
      headSha: pr.head.sha,
      headRepo: pr.head.repo?.full_name ?? null,
      author: pr.user.login,
    }));
    this.pullsEtag = response.headers.get("etag");
    return { pulls: this.pullsCache, changed: true, pollInterval };
  }

  /** Id of the poller's comment on a pull request, if there is one. */
  async findComment(prNumber: number): Promise<{ id: number; body: string } | null> {
    for (let page = 1; page <= 10; page++) {
      const response = await this.request(
        "GET",
        `/repos/${this.fullName}/issues/${prNumber}/comments?per_page=100&page=${page}`,
      );
      if (!response.ok) throw new Error(`GitHub: comentarios del PR #${prNumber}, HTTP ${response.status}`);
      const comments = (await response.json()) as Array<{ id: number; body: string }>;
      const found = comments.find((comment) => comment.body?.startsWith(COMMENT_MARKER));
      if (found) return { id: found.id, body: found.body };
      if (comments.length < 100) return null;
    }
    return null;
  }

  /** Creates or edits the single comment. Returns its id. */
  async upsertComment(prNumber: number, body: string, knownId?: number): Promise<number> {
    const id = knownId ?? (await this.findComment(prNumber))?.id;
    if (id !== undefined) {
      const response = await this.request("PATCH", `/repos/${this.fullName}/issues/comments/${id}`, { body });
      if (response.ok) return id;
      if (response.status !== 404) throw new Error(`GitHub: editar comentario, HTTP ${response.status}`);
    }
    const response = await this.request("POST", `/repos/${this.fullName}/issues/${prNumber}/comments`, { body });
    if (!response.ok) throw new Error(`GitHub: crear comentario en el PR #${prNumber}, HTTP ${response.status}`);
    return ((await response.json()) as { id: number }).id;
  }
}
