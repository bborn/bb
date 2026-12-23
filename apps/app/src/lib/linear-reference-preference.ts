import { useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { createJsonLocalStorage } from "./browser-storage";
import type { MarkdownLinearWorkspace } from "@/components/ui/markdown-reference-links";

export const LINEAR_REFERENCE_LINKS_STORAGE_KEY = "bb:linear-reference-links";

const DEFAULT_LINEAR_REFERENCE_LINKS: readonly MarkdownLinearWorkspace[] = [
  { workspace: "offerlabhq", teams: ["OL"] },
];

function isLinearWorkspaceList(
  value: unknown,
): value is readonly MarkdownLinearWorkspace[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === "object" &&
        entry !== null &&
        "workspace" in entry &&
        typeof entry.workspace === "string" &&
        entry.workspace.length > 0 &&
        "teams" in entry &&
        Array.isArray(entry.teams) &&
        entry.teams.every(
          (team: unknown) =>
            typeof team === "string" && /^[A-Z][A-Z0-9]+$/u.test(team),
        ),
    )
  );
}

const linearReferenceLinksAtom = atomWithStorage<
  readonly MarkdownLinearWorkspace[]
>(
  LINEAR_REFERENCE_LINKS_STORAGE_KEY,
  DEFAULT_LINEAR_REFERENCE_LINKS,
  createJsonLocalStorage<readonly MarkdownLinearWorkspace[]>(
    isLinearWorkspaceList,
  ),
  { getOnInit: true },
);

export function useLinearReferenceLinks(): readonly MarkdownLinearWorkspace[] {
  return useAtomValue(linearReferenceLinksAtom);
}
