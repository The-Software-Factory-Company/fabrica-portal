import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { COMMENT_MARKER, previewUrlFrom, renderComment } from "../../preview/comment.ts";
import { StreamSearcher } from "../../preview/isolation.ts";

describe("the pull request comment (ADR-062)", () => {
  test("every state starts with the marker, so the poller finds and edits its own comment", () => {
    const states = [
      renderComment({ status: "building", sha: "abcdef0123" }),
      renderComment({
        status: "ready",
        sha: "abcdef0123",
        url: "http://localhost:41006",
        email: "propietario@fabrica.test",
      }),
      renderComment({ status: "failed", sha: "abcdef0123", phase: "construcción", detail: "boom" }),
      renderComment({ status: "isolation-failed", sha: "abcdef0123", failures: ["x"] }),
      renderComment({ status: "evicted", sha: "abcdef0123" }),
      renderComment({ status: "closed" }),
      renderComment({ status: "ineligible", reason: "author", author: "stranger" }),
    ];
    for (const body of states) expect(body.startsWith(COMMENT_MARKER)).toBe(true);
  });

  test("the ready comment carries the link and the short sha (C5)", () => {
    const body = renderComment({
      status: "ready",
      sha: "abcdef0123",
      url: "http://localhost:41006",
      email: "propietario@fabrica.test",
    });
    expect(previewUrlFrom(body)).toBe("http://localhost:41006");
    expect(body).toContain("`abcdef0`");
    expect(body).toContain("`propietario@fabrica.test`");
  });

  test("no link unless the environment is ready", () => {
    expect(previewUrlFrom(renderComment({ status: "building", sha: "abcdef0123" }))).toBeNull();
    expect(previewUrlFrom("**http://localhost:41006** without marker")).toBeNull();
  });

  test("build output cannot break out of its code block", () => {
    const body = renderComment({ status: "failed", sha: "a", phase: "construcción", detail: "```\n# injected" });
    expect(body.match(/```/g)).toHaveLength(2);
  });
});

describe("secret search on the Mac side (ADR-072)", () => {
  test("finds a secret split across two chunks", () => {
    const searcher = new StreamSearcher([Buffer.from("s3cr3t-value"), Buffer.from("other")]);
    searcher.push(Buffer.from("....s3cr3t-"));
    searcher.push(Buffer.from("value...."));
    expect(searcher.foundIndexes()).toEqual([0]);
  });

  test("reports nothing when no secret is present", () => {
    const searcher = new StreamSearcher([Buffer.from("s3cr3t-value")]);
    searcher.push(Buffer.from("nothing here"));
    expect(searcher.foundIndexes()).toEqual([]);
  });
});

describe("configuration", () => {
  test("allowed authors and the limit are in fabrica.config.json", () => {
    const config = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../fabrica.config.json"), "utf8"));
    expect(config.preview.allowed_authors.length).toBeGreaterThan(0);
    expect(config.preview.max_environments).toBe(3);
    for (const image of Object.values(config.preview.images) as string[])
      expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});
