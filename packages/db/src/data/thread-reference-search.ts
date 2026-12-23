import { sql } from "drizzle-orm";
import {
  type ThreadReference,
  type ThreadReferenceReason,
  type ThreadSearchSourceKind,
  threadSearchSourceKindSchema,
} from "@bb/domain";
import type { DbConnection } from "../connection.js";
import {
  listThreadsWithPendingInteractionState,
  type ThreadWithPendingInteractionState,
} from "./threads.js";

export interface ThreadReferenceMatch {
  thread: ThreadWithPendingInteractionState;
  reasons: ThreadReferenceReason[];
}

export interface FindThreadsByReferenceArgs {
  references: readonly ThreadReference[];
  limit: number;
}

export const THREAD_REFERENCE_SEGMENT_SCAN_MAX = 400;
const DERIVED_BRANCH_SEGMENT_MAX = 40;
const DERIVED_BRANCH_CANDIDATE_MAX = 60;
const MIN_PREFIX_BRANCH_LENGTH = 10;
const THREAD_REFERENCE_CANDIDATE_MAX = 100;

type ReasonKind = ThreadReferenceReason["kind"];

const REASON_SCORE: Record<ReasonKind, number> = {
  thread_id: 100,
  environment_branch: 100,
  split_from_branch: 75,
  branch_named_with_reference: 70,
  title_mention: 60,
  message_mention: 30,
};
const MESSAGE_SCORE: Record<ThreadSearchSourceKind, number> = {
  title: 0,
  title_fallback: 0,
  user_message: 35,
  assistant_message: 30,
  system_message: 20,
};
const EXTRA_REASON_BONUS = 5;
const RELATED_BRANCH_SCORE_SPREAD = 15;
const MENTION_COUNT_BONUS_MAX = 5;

interface Evidence {
  kind: ReasonKind;
  label: string;
  score: number;
}

interface SegmentRow {
  threadId: string;
  sourceKind: string;
  text: string;
}

interface EnvironmentBranchRow {
  threadId: string;
  branchName: string;
  exact: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function referenceTokens(reference: ThreadReference): string[] {
  const source =
    reference.kind === "pull_request"
      ? String(reference.number)
      : reference.kind === "linear_issue"
        ? reference.identifier
        : reference.kind === "branch"
          ? reference.name
          : reference.id;
  return source.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function describeReference(reference: ThreadReference): string {
  switch (reference.kind) {
    case "pull_request":
      return `PR #${reference.number}`;
    case "linear_issue":
      return reference.identifier;
    case "branch":
      return reference.name;
    case "thread_id":
      return reference.id;
  }
}

function mentionPattern(reference: ThreadReference): RegExp | null {
  switch (reference.kind) {
    case "pull_request": {
      const number = String(reference.number);
      const forms = [
        `#${number}(?!\\d)`,
        `/pull/${number}(?!\\d)`,
        `\\bPR\\s*${number}(?!\\d)`,
      ];
      return new RegExp(`(?:${forms.join("|")})`, "i");
    }
    case "linear_issue":
      return new RegExp(
        `(?<![A-Za-z0-9])${escapeRegExp(reference.identifier)}(?!\\d)`,
        "i",
      );
    case "branch":
      return new RegExp(
        `(?<![\\w./-])${escapeRegExp(reference.name)}(?![\\w/-])`,
        "i",
      );
    case "thread_id":
      return null;
  }
}

function repoQualifiedPattern(reference: ThreadReference): RegExp | null {
  if (reference.kind !== "pull_request" || reference.repo === null) return null;
  return new RegExp(
    `${escapeRegExp(reference.repo)}(?:/pull/|#)${reference.number}(?!\\d)`,
    "i",
  );
}

function listMentionSegments(
  db: DbConnection,
  reference: ThreadReference,
): SegmentRow[] {
  const tokens = referenceTokens(reference);
  if (tokens.length === 0) return [];
  const phrase = `"${tokens.join(" ")}"`;
  return db.all<SegmentRow>(sql`
    SELECT
      segment.thread_id AS threadId,
      segment.source_kind AS sourceKind,
      segment.text AS text
    FROM thread_search_segments_fts AS hits
    CROSS JOIN thread_search_segments AS segment ON segment.rowid = hits.rowid
    WHERE thread_search_segments_fts MATCH ${phrase}
    ORDER BY segment.rowid DESC
    LIMIT ${THREAD_REFERENCE_SEGMENT_SCAN_MAX}
  `);
}

function listEnvironmentBranchThreads(
  db: DbConnection,
  branch: string,
): EnvironmentBranchRow[] {
  const wanted = branch.toLowerCase();
  return db.all<EnvironmentBranchRow>(sql`
    WITH related AS (
      SELECT
        environment.id AS environmentId,
        environment.branch_name AS branchName,
        lower(environment.branch_name) = ${wanted} AS exact
      FROM environments AS environment
      WHERE environment.branch_name IS NOT NULL
        AND (
          lower(environment.branch_name) = ${wanted}
          OR (
            length(environment.branch_name) >= ${MIN_PREFIX_BRANCH_LENGTH}
            AND length(${wanted}) > length(environment.branch_name)
            AND substr(${wanted}, 1, length(environment.branch_name))
              = lower(environment.branch_name)
            AND substr(${wanted}, length(environment.branch_name) + 1, 1)
              IN ('-', '/', '_', '.')
          )
        )
    )
    SELECT thread.id AS threadId, related.branchName AS branchName, related.exact AS exact
    FROM related
    JOIN threads AS thread ON thread.environment_id = related.environmentId
    WHERE thread.deleted_at IS NULL
    UNION
    SELECT link.thread_id, related.branchName, related.exact
    FROM related
    JOIN thread_environment_links AS link ON link.environment_id = related.environmentId
    JOIN threads AS thread ON thread.id = link.thread_id
    WHERE thread.deleted_at IS NULL
  `);
}

const BRANCH_IN_TEXT = /(?<![\w./:-])[\w.-]+(?:\/[\w.-]+)+(?![\w/])/g;

function branchesNamedIn(segments: readonly SegmentRow[]): string[] {
  const names = new Set<string>();
  for (const segment of segments.slice(0, DERIVED_BRANCH_SEGMENT_MAX)) {
    const text = segment.text.replace(/https?:\/\/\S+/g, " ");
    for (const match of text.matchAll(BRANCH_IN_TEXT)) {
      names.add(match[0].replace(/[.]+$/, ""));
      if (names.size >= DERIVED_BRANCH_CANDIDATE_MAX) return [...names];
    }
  }
  return [...names];
}

function addEvidence(
  byThread: Map<string, Evidence[]>,
  threadId: string,
  evidence: Evidence,
): void {
  const list = byThread.get(threadId) ?? [];
  const existing = list.findIndex((entry) => entry.kind === evidence.kind);
  if (existing === -1) {
    list.push(evidence);
  } else if (list[existing]!.score < evidence.score) {
    list[existing] = evidence;
  }
  byThread.set(threadId, list);
}

function addBranchEvidence(
  db: DbConnection,
  byThread: Map<string, Evidence[]>,
  branch: string,
  kinds: { exact: ReasonKind; related: ReasonKind },
  context: string | null,
): void {
  for (const row of listEnvironmentBranchThreads(db, branch)) {
    const exact = row.exact === 1;
    const suffix = context === null ? "" : `, named with ${context}`;
    const kind = exact ? kinds.exact : kinds.related;
    addEvidence(byThread, row.threadId, {
      kind,
      label: exact
        ? `Worked on branch ${row.branchName}${suffix}`
        : `Split from branch ${row.branchName}${suffix}`,
      score: exact
        ? REASON_SCORE[kind]
        : REASON_SCORE[kind] -
          RELATED_BRANCH_SCORE_SPREAD *
            (1 - row.branchName.length / branch.length),
    });
  }
}

function addMentionEvidence(
  byThread: Map<string, Evidence[]>,
  segments: readonly SegmentRow[],
  reference: ThreadReference,
): void {
  const pattern = mentionPattern(reference);
  if (pattern === null) return;
  const qualified = repoQualifiedPattern(reference);
  const description = describeReference(reference);
  const counts = new Map<string, { messages: number; best: number }>();
  const titled = new Set<string>();
  for (const segment of segments) {
    if (!pattern.test(segment.text)) continue;
    const sourceKind = threadSearchSourceKindSchema.safeParse(
      segment.sourceKind,
    );
    if (!sourceKind.success) continue;
    if (
      sourceKind.data === "title" ||
      sourceKind.data === "title_fallback"
    ) {
      titled.add(segment.threadId);
      continue;
    }
    const entry = counts.get(segment.threadId) ?? { messages: 0, best: 0 };
    entry.messages += 1;
    const boost = qualified?.test(segment.text) === true ? 5 : 0;
    entry.best = Math.max(entry.best, MESSAGE_SCORE[sourceKind.data] + boost);
    counts.set(segment.threadId, entry);
  }
  for (const threadId of titled) {
    addEvidence(byThread, threadId, {
      kind: "title_mention",
      label: `${description} is in the title`,
      score: REASON_SCORE.title_mention,
    });
  }
  for (const [threadId, entry] of counts) {
    addEvidence(byThread, threadId, {
      kind: "message_mention",
      label:
        entry.messages === 1
          ? `Mentions ${description}`
          : `Mentions ${description} in ${entry.messages} messages`,
      score:
        entry.best + Math.min(entry.messages - 1, MENTION_COUNT_BONUS_MAX),
    });
  }
}

export function findThreadsByReference(
  db: DbConnection,
  args: FindThreadsByReferenceArgs,
): ThreadReferenceMatch[] {
  const byThread = new Map<string, Evidence[]>();
  for (const reference of args.references) {
    const label = describeReference(reference);
    if (reference.kind === "thread_id") {
      addEvidence(byThread, reference.id, {
        kind: "thread_id",
        label: "Thread ID",
        score: REASON_SCORE.thread_id,
      });
      continue;
    }
    if (reference.kind === "branch") {
      addBranchEvidence(
        db,
        byThread,
        reference.name,
        { exact: "environment_branch", related: "split_from_branch" },
        null,
      );
    }
    const segments = listMentionSegments(db, reference);
    addMentionEvidence(byThread, segments, reference);
    if (reference.kind === "pull_request" || reference.kind === "linear_issue") {
      const pattern = mentionPattern(reference);
      const citing = segments.flatMap((segment) =>
        segment.text
          .split("\n")
          .filter((line) => pattern?.test(line) === true)
          .map((line) => ({ ...segment, text: line })),
      );
      for (const branch of branchesNamedIn(citing)) {
        addBranchEvidence(
          db,
          byThread,
          branch,
          {
            exact: "branch_named_with_reference",
            related: "branch_named_with_reference",
          },
          label,
        );
      }
    }
  }
  const candidates = [...byThread.entries()]
    .map(([threadId, evidence]) => {
      const sorted = [...evidence].sort((a, b) => b.score - a.score);
      const score =
        (sorted[0]?.score ?? 0) + EXTRA_REASON_BONUS * (sorted.length - 1);
      return { threadId, score, reasons: sorted };
    })
    .sort((a, b) => b.score - a.score || a.threadId.localeCompare(b.threadId))
    .slice(0, THREAD_REFERENCE_CANDIDATE_MAX);
  const threadsById = new Map(
    listThreadsWithPendingInteractionState(db, {
      threadIds: candidates.map((entry) => entry.threadId),
    }).map((thread) => [thread.id, thread]),
  );
  return candidates
    .flatMap((entry) => {
      const thread = threadsById.get(entry.threadId);
      return thread === undefined ? [] : [{ thread, ...entry }];
    })
    .sort(
      (a, b) => b.score - a.score || b.thread.updatedAt - a.thread.updatedAt,
    )
    .slice(0, args.limit)
    .map(({ thread, reasons }) => ({
      thread,
      reasons: reasons.map(({ kind, label }) => ({ kind, label })),
    }));
}
