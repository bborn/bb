import { threads } from "@bb/db";
import { threadSchema } from "@bb/domain";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { registerTestHostRpcCapture } from "../helpers/commands.js";
import { installFakeGitWorktreeProvider } from "../helpers/environment-provider.js";
import { readJson } from "../helpers/json.js";
import {
  seedHostSession,
  seedPrimaryHost,
  seedProjectWithSource,
} from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

const SESSION = "8f3bdd08-d172-4a90-b867-bde64d9f120f";

async function create(
  harness: TestAppHarness,
  hostId: string,
  projectId: string,
  extra: Record<string, unknown>,
) {
  return harness.app.request("/api/v1/threads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      origin: "sdk",
      projectId,
      providerId: "claude-code",
      input: [{ type: "text", text: "pick up where you left off" }],
      environment: {
        type: "host",
        hostId,
        workspace: { type: "managed-worktree", baseBranch: { kind: "named", name: "main" } },
      },
      ...extra,
    }),
  });
}

describe("spawning a thread that continues an existing Claude session", () => {
  it("starts the thread as a fork of that session", async () => {
    await withTestHarness(async (harness) => {
      installFakeGitWorktreeProvider();
      const { host, session } = seedHostSession(harness.deps);
      seedPrimaryHost(harness.deps, host.id);
      registerTestHostRpcCapture(harness, { hostId: host.id, sessionId: session.id });
      const { project } = seedProjectWithSource(harness.deps, { hostId: host.id, path: "/tmp/resume-src" });

      const response = await create(harness, host.id, project.id, { resumeProviderSessionId: SESSION });
      expect(response.status).toBe(201);
      const thread = threadSchema.parse(await readJson(response));
      const row = harness.db.select({ ctx: threads.startupContext }).from(threads).where(eq(threads.id, thread.id)).get();
      expect(JSON.parse(row?.ctx ?? "{}")).toMatchObject({ request: { fork: { sourceProviderThreadId: SESSION } } });
    });
  });

  it("refuses a provider that cannot resume by id, a non-UUID, and a fork", async () => {
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps);
      const { project } = seedProjectWithSource(harness.deps, { hostId: host.id, path: "/tmp/resume-src" });
      const codex = await create(harness, host.id, project.id, { providerId: "codex", resumeProviderSessionId: SESSION });
      expect(codex.status).toBe(400);
      const notUuid = await create(harness, host.id, project.id, { resumeProviderSessionId: "latest" });
      expect(notUuid.status).toBe(400);
      const fork = await create(harness, host.id, project.id, {
        resumeProviderSessionId: SESSION,
        originKind: "fork",
        sourceThreadId: "thr_x",
      });
      expect(fork.status).toBe(400);
    });
  });
});
