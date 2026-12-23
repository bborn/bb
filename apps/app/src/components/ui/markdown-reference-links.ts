import type { Parent, PhrasingContent, Root, Text } from "mdast";
import { resolveMarkdownLocalFileTarget } from "./markdown-link-target.js";
import type { MarkdownLocalFileLinkRouting } from "./markdown-link-routing.js";

export interface MarkdownReferenceLinks {
  github: { owner: string; repo: string } | null;
  linear: readonly MarkdownLinearWorkspace[];
}

export interface MarkdownLinearWorkspace {
  workspace: string;
  teams: readonly string[];
}

interface ReferenceLinkOptions {
  localFile: MarkdownLocalFileLinkRouting | undefined;
  references: MarkdownReferenceLinks;
}

interface ReferenceMatch {
  start: number;
  end: number;
  url: string;
}

const TEXT_FILE_EXTENSIONS = [
  "md",
  "mdx",
  "markdown",
  "txt",
  "json",
  "jsonl",
  "yml",
  "yaml",
  "toml",
  "csv",
  "tsv",
  "log",
  "ini",
  "xml",
  "html",
  "css",
  "scss",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "rs",
  "go",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "sql",
  "vue",
  "svelte",
  "erb",
  "ex",
  "exs",
  "lua",
  "tf",
  "proto",
  "graphql",
] as const;

const BARE_FILENAME_EXTENSIONS: ReadonlySet<string> = new Set([
  "md",
  "mdx",
  "markdown",
  "txt",
  "json",
  "jsonl",
  "yml",
  "yaml",
  "toml",
  "csv",
  "tsv",
  "tsx",
  "py",
  "rb",
  "rs",
  "sh",
  "sql",
  "html",
  "css",
]);

const PATH_SEGMENT = String.raw`[\p{L}\p{N}_@+.\-]+`;
const PATH_PATTERN = new RegExp(
  String.raw`(?<![\p{L}\p{N}_/\\.@~:\-])` +
    String.raw`((?:~\/|\/|\.{1,2}\/)?(?:${PATH_SEGMENT}\/)*${PATH_SEGMENT}\.(${TEXT_FILE_EXTENSIONS.join("|")}))` +
    String.raw`((?::\d+(?:-\d+)?)?)(?![\p{L}\p{N}_/\\\-]|\.[\p{L}\p{N}])`,
  "giu",
);
const DOMAIN_FIRST_SEGMENT =
  /^[\w-]+\.(?:com|org|net|io|dev|app|ai|co|so|sh)$/iu;

const GITHUB_QUALIFIED_PR_PATTERN =
  /(?<![\p{L}\p{N}_/.\-])([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)#(\d{1,7})(?![\p{L}\p{N}_])/gu;
const GITHUB_PR_WORD_PATTERN =
  /(?<![\p{L}\p{N}_])(?:PRs?|pull requests?)\s+#?(\d{1,7})(?![\p{L}\p{N}_])/giu;
const GITHUB_BARE_PR_PATTERN =
  /(?<![\p{L}\p{N}_&#/])#(\d{2,6})(?![\p{L}\p{N}_])/gu;
const LINEAR_ID_PATTERN =
  /(?<![\p{L}\p{N}_\-/])([A-Z][A-Z0-9]{1,9})-(\d{1,6})(?![\p{L}\p{N}_])/gu;

const SKIPPED_PARENT_TYPES: ReadonlySet<string> = new Set([
  "link",
  "linkReference",
  "definition",
  "image",
  "imageReference",
  "inlineCode",
  "code",
  "html",
  "math",
  "inlineMath",
]);

export function parseGitHubRemote(
  remoteUrl: string | null | undefined,
): { owner: string; repo: string } | null {
  if (remoteUrl === null || remoteUrl === undefined) return null;
  const match =
    /^(?:[^@/\s]+@)?github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/iu.exec(
      remoteUrl.trim(),
    ) ??
    /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/iu.exec(
      remoteUrl.trim(),
    );
  if (match === null) return null;
  const [, owner, repo] = match;
  return owner === undefined || repo === undefined ? null : { owner, repo };
}

function githubPullUrl(owner: string, repo: string, number: string): string {
  return `https://github.com/${owner}/${repo}/pull/${number}`;
}

function collectPathMatches(
  text: string,
  localFile: MarkdownLocalFileLinkRouting | undefined,
): ReferenceMatch[] {
  if (localFile === undefined) return [];
  const matches: ReferenceMatch[] = [];
  for (const match of text.matchAll(PATH_PATTERN)) {
    const [, path, extension, lineSuffix = ""] = match;
    if (path === undefined || extension === undefined) continue;
    const hasDirectory = path.includes("/");
    if (
      !hasDirectory &&
      !BARE_FILENAME_EXTENSIONS.has(extension.toLowerCase())
    ) {
      continue;
    }
    const firstSegment = path
      .replace(/^(?:~\/|\/|\.{1,2}\/)/u, "")
      .split("/")[0];
    if (
      hasDirectory &&
      !/^(?:~\/|\/|\.{1,2}\/)/u.test(path) &&
      firstSegment !== undefined &&
      DOMAIN_FIRST_SEGMENT.test(firstSegment)
    ) {
      continue;
    }
    const start = match.index;
    const withLine = `${path}${lineSuffix}`;
    for (const candidate of lineSuffix === "" ? [path] : [withLine, path]) {
      const target = resolveMarkdownLocalFileTarget(
        candidate,
        localFile.absoluteLinks,
        localFile.relativeLinks,
      );
      if (target === null) continue;
      matches.push({
        start,
        end: start + candidate.length,
        url: candidate,
      });
      break;
    }
  }
  return matches;
}

function collectGitHubMatches(
  text: string,
  github: MarkdownReferenceLinks["github"],
): ReferenceMatch[] {
  const matches: ReferenceMatch[] = [];
  for (const match of text.matchAll(GITHUB_QUALIFIED_PR_PATTERN)) {
    const [whole, owner, repo, number] = match;
    if (owner === undefined || repo === undefined || number === undefined) {
      continue;
    }
    matches.push({
      start: match.index,
      end: match.index + whole.length,
      url: githubPullUrl(owner, repo, number),
    });
  }
  if (github === null) return matches;
  for (const pattern of [GITHUB_PR_WORD_PATTERN, GITHUB_BARE_PR_PATTERN]) {
    for (const match of text.matchAll(pattern)) {
      const [whole, number] = match;
      if (number === undefined) continue;
      if (pattern === GITHUB_BARE_PR_PATTERN && /^(\d)\1+$/u.test(number)) {
        continue;
      }
      matches.push({
        start: match.index,
        end: match.index + whole.length,
        url: githubPullUrl(github.owner, github.repo, number),
      });
    }
  }
  return matches;
}

function collectLinearMatches(
  text: string,
  linear: MarkdownReferenceLinks["linear"],
): ReferenceMatch[] {
  if (linear.length === 0) return [];
  const matches: ReferenceMatch[] = [];
  for (const match of text.matchAll(LINEAR_ID_PATTERN)) {
    const [whole, team, number] = match;
    if (team === undefined || number === undefined) continue;
    const workspace = linear.find((entry) => entry.teams.includes(team));
    if (workspace === undefined) continue;
    matches.push({
      start: match.index,
      end: match.index + whole.length,
      url: `https://linear.app/${encodeURIComponent(workspace.workspace)}/issue/${team}-${number}`,
    });
  }
  return matches;
}

function selectNonOverlapping(matches: ReferenceMatch[]): ReferenceMatch[] {
  const sorted = [...matches].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  );
  const selected: ReferenceMatch[] = [];
  let lastEnd = -1;
  for (const match of sorted) {
    if (match.start < lastEnd) continue;
    selected.push(match);
    lastEnd = match.end;
  }
  return selected;
}

export function findReferenceMatches(
  text: string,
  { localFile, references }: ReferenceLinkOptions,
): ReferenceMatch[] {
  return selectNonOverlapping([
    ...collectPathMatches(text, localFile),
    ...collectGitHubMatches(text, references.github),
    ...collectLinearMatches(text, references.linear),
  ]);
}

function splitTextNode(
  node: Text,
  options: ReferenceLinkOptions,
): PhrasingContent[] | null {
  const matches = findReferenceMatches(node.value, options);
  if (matches.length === 0) return null;
  const result: PhrasingContent[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start > cursor) {
      result.push({
        type: "text",
        value: node.value.slice(cursor, match.start),
      });
    }
    result.push({
      type: "link",
      url: match.url,
      title: null,
      children: [
        { type: "text", value: node.value.slice(match.start, match.end) },
      ],
    });
    cursor = match.end;
  }
  if (cursor < node.value.length) {
    result.push({ type: "text", value: node.value.slice(cursor) });
  }
  return result;
}

function linkReferencesIn(node: Parent, options: ReferenceLinkOptions): void {
  const next: Parent["children"] = [];
  let changed = false;
  for (const child of node.children) {
    if (child.type === "text" && child.data?.hName === undefined) {
      const replacement = splitTextNode(child, options);
      if (replacement !== null) {
        next.push(...replacement);
        changed = true;
        continue;
      }
    } else if ("children" in child && !SKIPPED_PARENT_TYPES.has(child.type)) {
      linkReferencesIn(child as Parent, options);
    }
    next.push(child);
  }
  if (changed) node.children = next;
}

export function remarkReferenceLinks(options: ReferenceLinkOptions) {
  return (tree: Root) => {
    linkReferencesIn(tree as Parent, options);
  };
}

export function areMarkdownReferenceLinksEqual(
  previous: MarkdownReferenceLinks | undefined,
  next: MarkdownReferenceLinks | undefined,
): boolean {
  if (previous === next) return true;
  if (previous === undefined || next === undefined) return false;
  return (
    previous.github?.owner === next.github?.owner &&
    previous.github?.repo === next.github?.repo &&
    previous.linear.length === next.linear.length &&
    previous.linear.every((entry, index) => {
      const other = next.linear[index];
      return (
        other !== undefined &&
        entry.workspace === other.workspace &&
        entry.teams.join() === other.teams.join()
      );
    })
  );
}
