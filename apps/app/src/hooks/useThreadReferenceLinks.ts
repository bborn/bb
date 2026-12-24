import { useMemo } from "react";
import {
  parseGitHubRemote,
  type MarkdownReferenceLinks,
} from "@/components/ui/markdown-reference-links";
import { useCachedProjectGitRemoteUrl } from "@/hooks/queries/sidebar-navigation-query";
import { useLinearReferenceLinks } from "@/lib/linear-reference-preference";

type GitHubRepo = { owner: string; repo: string };

export const PR_REPO_OVERRIDES: Readonly<Record<string, GitHubRepo>> = {
  "bborn/influencekit-gm": { owner: "bborn", repo: "influencekit" },
  "bborn/offerlab-gm": { owner: "offerlab", repo: "offerlab" },
};

export function resolvePullRequestRepo(
  remoteUrl: string | null | undefined,
): GitHubRepo | null {
  const remote = parseGitHubRemote(remoteUrl);
  if (remote === null) return null;
  const key = `${remote.owner}/${remote.repo}`.toLowerCase();
  return Object.hasOwn(PR_REPO_OVERRIDES, key)
    ? PR_REPO_OVERRIDES[key]!
    : remote;
}

export function useThreadReferenceLinks(
  projectId: string | undefined,
): MarkdownReferenceLinks {
  const remoteUrl = useCachedProjectGitRemoteUrl(projectId);
  const linear = useLinearReferenceLinks();
  const github = useMemo(() => resolvePullRequestRepo(remoteUrl), [remoteUrl]);
  return useMemo(() => ({ github, linear }), [github, linear]);
}
