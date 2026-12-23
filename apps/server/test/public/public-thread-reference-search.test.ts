import { archiveThread, upsertThreadSearchSegments } from "@bb/db";
import { threadReferenceSearchResponseSchema } from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import { readJson } from "../helpers/json.js";
import {
  seedHostSession,
  seedProjectWithSource,
  seedThread,
} from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

describe("public thread reference route", () => {
  it("finds an archived thread by a pasted pull request URL", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps);
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const thread = seedThread(harness.deps, {
        projectId: project.id,
        title: "speed up the suite",
      });
      upsertThreadSearchSegments(harness.deps.db, {
        segments: [
          {
            threadId: thread.id,
            sourceKind: "assistant_message",
            sourceKey: "event:1",
            sourceSeq: 1,
            text: "Opened https://github.com/offerlab/offerlab/pull/4633 for review",
          },
        ],
      });
      archiveThread(harness.deps.db, harness.deps.hub, thread.id);

      const response = await harness.app.request(
        `/api/v1/threads/by-reference?query=${encodeURIComponent(
          "https://github.com/offerlab/offerlab/pull/4633",
        )}`,
      );

      expect(response.status).toBe(200);
      const body = threadReferenceSearchResponseSchema.parse(
        await readJson(response),
      );
      expect(body.references).toEqual([
        { kind: "pull_request", number: 4633, repo: "offerlab/offerlab" },
      ]);
      expect(body.results.map((result) => result.thread.id)).toEqual([
        thread.id,
      ]);
      expect(body.results[0]?.thread.archivedAt).not.toBeNull();
      expect(body.results[0]?.reasons[0]?.label).toBe("Mentions PR #4633");
    });
  });

  it("returns no references for ordinary text and keeps hidden threads out", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps);
      const { project } = seedProjectWithSource(harness.deps, {
        hostId: host.id,
      });
      const hidden = seedThread(harness.deps, {
        projectId: project.id,
        visibility: "hidden",
      });

      const ordinary = threadReferenceSearchResponseSchema.parse(
        await readJson(
          await harness.app.request("/api/v1/threads/by-reference?query=dark"),
        ),
      );
      const byId = threadReferenceSearchResponseSchema.parse(
        await readJson(
          await harness.app.request(
            `/api/v1/threads/by-reference?query=${hidden.id}`,
          ),
        ),
      );

      expect(ordinary).toEqual({ references: [], results: [] });
      expect(byId.results).toEqual([]);
    });
  });
});
