import { z } from "zod";

export const threadReferenceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("pull_request"),
      number: z.number().int().positive(),
      repo: z.string().nullable(),
    })
    .strict(),
  z
    .object({ kind: z.literal("linear_issue"), identifier: z.string() })
    .strict(),
  z.object({ kind: z.literal("branch"), name: z.string() }).strict(),
  z.object({ kind: z.literal("thread_id"), id: z.string() }).strict(),
]);
export type ThreadReference = z.infer<typeof threadReferenceSchema>;

const PULL_REQUEST_PATH = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/;
const GITHUB_BRANCH_PATH = /^\/([^/]+)\/([^/]+)\/tree\/(.+)$/;
const LINEAR_ISSUE_PATH =
  /^\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]{0,9}-\d+)(?:\/|$)/;
const SHORT_PULL_REQUEST = /^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/;
const LINEAR_IDENTIFIER = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d+)$/;
const THREAD_ID = /^thr_[a-z0-9]+$/;
const BRANCH_NAME = /^[\w.@+-]+(?:\/[\w.@+-]+)*$/;
const MIN_BRANCH_LENGTH = 4;

function pullRequest(
  repo: string | null,
  number: string,
): ThreadReference | null {
  const parsed = Number.parseInt(number, 10);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? { kind: "pull_request", number: parsed, repo }
    : null;
}

function fromUrl(url: URL): ThreadReference[] {
  const host = url.hostname.toLowerCase();
  if (host === "github.com" || host === "www.github.com") {
    const pull = PULL_REQUEST_PATH.exec(url.pathname);
    if (pull !== null) {
      const found = pullRequest(
        `${pull[1]}/${pull[2]}`.toLowerCase(),
        pull[3]!,
      );
      return found === null ? [] : [found];
    }
    const tree = GITHUB_BRANCH_PATH.exec(url.pathname);
    if (tree !== null) {
      try {
        return [{ kind: "branch", name: decodeURIComponent(tree[3]!) }];
      } catch {
        return [];
      }
    }
    return [];
  }
  if (host === "linear.app") {
    const issue = LINEAR_ISSUE_PATH.exec(url.pathname);
    return issue === null
      ? []
      : [{ kind: "linear_issue", identifier: issue[1]!.toUpperCase() }];
  }
  return [];
}

function looksLikeBranch(value: string): boolean {
  return (
    value.length >= MIN_BRANCH_LENGTH &&
    /[/-]/.test(value) &&
    !/^\d+$/.test(value) &&
    BRANCH_NAME.test(value)
  );
}

export function parseThreadReferences(input: string): ThreadReference[] {
  const text = input.trim();
  if (text.length === 0 || /\s/.test(text)) return [];
  if (/^https?:\/\//i.test(text)) {
    try {
      return fromUrl(new URL(text));
    } catch {
      return [];
    }
  }
  if (THREAD_ID.test(text)) return [{ kind: "thread_id", id: text }];
  const short = SHORT_PULL_REQUEST.exec(text);
  if (short !== null) {
    const found = pullRequest(short[1]?.toLowerCase() ?? null, short[2]!);
    return found === null ? [] : [found];
  }
  const references: ThreadReference[] = [];
  const linear = LINEAR_IDENTIFIER.exec(text);
  if (linear !== null) {
    references.push({
      kind: "linear_issue",
      identifier: `${linear[1]!.toUpperCase()}-${linear[2]}`,
    });
  }
  if (looksLikeBranch(text)) references.push({ kind: "branch", name: text });
  return references;
}

export const threadReferenceReasonSchema = z
  .object({
    kind: z.enum([
      "thread_id",
      "environment_branch",
      "split_from_branch",
      "branch_named_with_reference",
      "title_mention",
      "message_mention",
    ]),
    label: z.string(),
  })
  .strict();
export type ThreadReferenceReason = z.infer<typeof threadReferenceReasonSchema>;
