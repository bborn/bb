import { describe, expect, it } from "vitest";
import { resolvePullRequestRepo } from "./useThreadReferenceLinks";

describe("resolvePullRequestRepo", () => {
  it.each([
    ["git@github.com:bborn/influencekit-gm.git", "bborn", "influencekit"],
    ["https://github.com/BBorn/InfluenceKit-GM", "bborn", "influencekit"],
    ["https://github.com/bborn/offerlab-gm.git", "offerlab", "offerlab"],
    ["git@github.com:Bborn/OfferLab-GM.git", "offerlab", "offerlab"],
  ])("maps %s to the PR repo", (remote, owner, repo) => {
    expect(resolvePullRequestRepo(remote)).toEqual({ owner, repo });
  });

  it("leaves other remotes alone", () => {
    expect(resolvePullRequestRepo("git@github.com:bborn/bb.git")).toEqual({
      owner: "bborn",
      repo: "bb",
    });
  });

  it("returns null for missing or non-GitHub remotes", () => {
    expect(resolvePullRequestRepo(null)).toBeNull();
    expect(resolvePullRequestRepo("https://gitlab.com/a/b.git")).toBeNull();
  });
});
