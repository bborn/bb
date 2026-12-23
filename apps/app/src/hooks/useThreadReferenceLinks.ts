import { useMemo } from "react";
import {
  parseGitHubRemote,
  type MarkdownReferenceLinks,
} from "@/components/ui/markdown-reference-links";
import { useCachedProjectGitRemoteUrl } from "@/hooks/queries/sidebar-navigation-query";
import { useLinearReferenceLinks } from "@/lib/linear-reference-preference";

export function useThreadReferenceLinks(
  projectId: string | undefined,
): MarkdownReferenceLinks {
  const remoteUrl = useCachedProjectGitRemoteUrl(projectId);
  const linear = useLinearReferenceLinks();
  const github = useMemo(() => parseGitHubRemote(remoteUrl), [remoteUrl]);
  return useMemo(() => ({ github, linear }), [github, linear]);
}
