import { describe, expect, it } from "vitest";
import * as domain from "@bb/domain";
import { noopNotifier } from "../../src/notifier.js";
import { createEnvironment } from "../../src/data/environments.js";
import { upsertHost } from "../../src/data/hosts.js";
import { createProject } from "../../src/data/projects.js";
import { findThreadsByReference } from "../../src/data/thread-reference-search.js";
import { linkThreadEnvironment } from "../../src/data/thread-environment-links.js";
import {
  archiveThread,
  createThread,
  upsertThreadSearchSegments,
} from "../../src/data/threads.js";
import { getOwnerUserId } from "../../src/data/users.js";
import { createMigratedConnection } from "../../src/testing.js";

function setup() {
  const db = createMigratedConnection();
  const host = upsertHost(db, noopNotifier, { name: "test-host" });
  const { project } = createProject(db, noopNotifier, {
    name: "test-project",
    source: { type: "local_path", hostId: host.id, path: "/tmp/test" },
  });
  let nextPath = 0;
  const addThread = (args: { branch?: string; title?: string }) => {
    const environment = createEnvironment(db, noopNotifier, {
      projectId: project.id,
      hostId: host.id,
      path: `/tmp/environment-${nextPath++}`,
      branchName: args.branch ?? null,
      providerOwnsPath: false,
      status: "ready",
      environmentProvider: null,
    });
    const thread = createThread(db, noopNotifier, {
      createdByUserId: getOwnerUserId(db),
      projectId: project.id,
      providerId: "codex",
      environmentId: environment.id,
      title: args.title ?? null,
      status: "idle",
    });
    return { thread, environment };
  };
  const say = (
    threadId: string,
    text: string,
    sourceKind: "user_message" | "assistant_message" = "assistant_message",
  ) => {
    upsertThreadSearchSegments(db, {
      segments: [
        {
          threadId,
          sourceKind,
          sourceKey: `event:${text.length}:${Math.random()}`,
          sourceSeq: 1,
          text,
        },
      ],
    });
  };
  const find = (query: string) =>
    findThreadsByReference(db, {
      references: domain.parseThreadReferences(query),
      limit: 10,
    });
  return { db, host, project, addThread, say, find };
}

describe("findThreadsByReference", () => {
  it("ranks the thread on the branch first, even when it is archived", () => {
    const { db, addThread, say, find } = setup();
    const worker = addThread({ branch: "bb/test-suite-speed" });
    const head = addThread({ branch: "bb/head-work", title: "Engineering head" });
    say(head.thread.id, "Opened bb/test-suite-speed for review");
    archiveThread(db, noopNotifier, worker.thread.id);

    const results = find("bb/test-suite-speed");

    expect(results.map((match) => match.thread.id)).toEqual([
      worker.thread.id,
      head.thread.id,
    ]);
    expect(results[0]?.reasons[0]).toMatchObject({
      kind: "environment_branch",
      label: "Worked on branch bb/test-suite-speed",
    });
    expect(results[0]?.thread.archivedAt).not.toBeNull();
    expect(results[1]?.reasons[0]?.kind).toBe("message_mention");
  });

  it("finds the thread a pasted branch was split from", () => {
    const { addThread, find } = setup();
    const worker = addThread({ branch: "bb/test-suite-speed" });
    const ancestor = addThread({ branch: "bb/test-suite" });

    const results = find("bb/test-suite-speed-tests-only");

    expect(results.map((match) => match.thread.id)).toEqual([
      worker.thread.id,
      ancestor.thread.id,
    ]);
    expect(results[0]?.reasons[0]).toMatchObject({
      kind: "split_from_branch",
      label: "Split from branch bb/test-suite-speed",
    });
  });

  it("matches a branch in an environment the thread used earlier", () => {
    const { db, addThread, find } = setup();
    const first = addThread({ branch: "bb/old-branch-name" });
    const second = addThread({ branch: "bb/new-branch-name" });
    linkThreadEnvironment(db, {
      threadId: second.thread.id,
      environmentId: first.environment.id,
      origin: "attached",
    });

    const ids = find("bb/old-branch-name").map((match) => match.thread.id);

    expect(ids).toContain(second.thread.id);
  });

  it("resolves a pull request through the branch named next to it", () => {
    const { addThread, say, find } = setup();
    const worker = addThread({ branch: "bb/test-suite-speed" });
    const head = addThread({ title: "Engineering head" });
    say(
      head.thread.id,
      "Opened https://github.com/offerlab/offerlab/pull/4633 from bb/test-suite-speed-tests-only",
    );

    const results = find("https://github.com/offerlab/offerlab/pull/4633");

    expect(results.map((match) => match.thread.id)).toEqual([
      worker.thread.id,
      head.thread.id,
    ]);
    expect(results[0]?.reasons[0]).toMatchObject({
      kind: "branch_named_with_reference",
    });
    expect(results[1]?.reasons[0]).toMatchObject({
      kind: "message_mention",
      label: "Mentions PR #4633",
    });
  });

  it("does not treat a longer pull request number as a match", () => {
    const { addThread, say, find } = setup();
    const other = addThread({});
    say(other.thread.id, "See #46330 and /pull/46331");

    expect(find("#4633")).toEqual([]);
  });

  it("matches a Linear id in a title or message, not a longer id", () => {
    const { addThread, say, find } = setup();
    const titled = addThread({ title: "OL-482 speed up the suite" });
    const mentioned = addThread({});
    const unrelated = addThread({});
    say(mentioned.thread.id, "Working on ol-482 now");
    say(unrelated.thread.id, "Working on OL-4820 instead");

    const ids = find("OL-482").map((match) => match.thread.id);

    expect(ids).toContain(mentioned.thread.id);
    expect(ids).not.toContain(unrelated.thread.id);
    expect(titled.thread.id).toBeDefined();
  });

  it("finds a thread by its id and ignores deleted ones", () => {
    const { addThread, find } = setup();
    const { thread } = addThread({});

    expect(find(thread.id).map((match) => match.thread.id)).toEqual([thread.id]);
    expect(find("thr_doesnotexist")).toEqual([]);
  });

  it("returns nothing for text that is not a reference", () => {
    const { find } = setup();
    expect(find("dark mode")).toEqual([]);
  });
});
