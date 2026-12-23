import { describe, expect, it } from "vitest";
import { parseThreadReferences } from "../src/thread-reference.js";

describe("parseThreadReferences", () => {
  it("reads a GitHub pull request URL, with or without a sub-page", () => {
    const expected = [
      { kind: "pull_request", number: 4633, repo: "offerlab/offerlab" },
    ];
    expect(
      parseThreadReferences("https://github.com/offerlab/offerlab/pull/4633"),
    ).toEqual(expected);
    expect(
      parseThreadReferences(
        " https://github.com/OfferLab/offerlab/pull/4633/files#diff-1 ",
      ),
    ).toEqual(expected);
  });

  it("reads #1234 and owner/repo#1234", () => {
    expect(parseThreadReferences("#1234")).toEqual([
      { kind: "pull_request", number: 1234, repo: null },
    ]);
    expect(parseThreadReferences("offerlab/offerlab#1234")).toEqual([
      { kind: "pull_request", number: 1234, repo: "offerlab/offerlab" },
    ]);
    expect(parseThreadReferences("#0")).toEqual([]);
  });

  it("reads a Linear issue id or URL", () => {
    expect(parseThreadReferences("ol-482")).toEqual([
      { kind: "linear_issue", identifier: "OL-482" },
      { kind: "branch", name: "ol-482" },
    ]);
    expect(
      parseThreadReferences(
        "https://linear.app/offerlab/issue/OL-482/speed-up-tests",
      ),
    ).toEqual([{ kind: "linear_issue", identifier: "OL-482" }]);
  });

  it("reads a branch name and a GitHub branch URL", () => {
    expect(parseThreadReferences("bb/test-suite-speed-tests-only")).toEqual([
      { kind: "branch", name: "bb/test-suite-speed-tests-only" },
    ]);
    expect(
      parseThreadReferences("https://github.com/o/r/tree/bb/test-suite-speed"),
    ).toEqual([{ kind: "branch", name: "bb/test-suite-speed" }]);
  });

  it("reads a thread id", () => {
    expect(parseThreadReferences("thr_599ryq9c5i")).toEqual([
      { kind: "thread_id", id: "thr_599ryq9c5i" },
    ]);
  });

  it("leaves ordinary search text alone", () => {
    for (const text of [
      "",
      "settings",
      "dark mode",
      "open settings",
      "main",
      "123",
      "https://example.com/a/b/pull/12",
      "https://github.com/o/r/issues/12",
    ]) {
      expect(parseThreadReferences(text), text).toEqual([]);
    }
  });
});
