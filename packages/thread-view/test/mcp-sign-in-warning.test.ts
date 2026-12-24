import { threadScope } from "@bb/domain";
import { describe, expect, it } from "vitest";
import {
  createTimelineEventFactory,
  renderTimelineFixture,
} from "./timeline-test-harness.js";

describe("MCP sign-in warnings", () => {
  it("are hidden while other warnings still render", () => {
    const event = createTimelineEventFactory({
      threadId: "thr_mcp_warning",
      turnId: "turn-1",
    });
    const plainWarning = event.providerWarning({
      seq: 15,
      summary: "Plain turn warning",
    });
    const signInWarning = event.providerWarning({
      seq: 20,
      summary: 'MCP server "linear" needs you to sign in again',
    });

    const rendered = renderTimelineFixture({
      completedTurnDisplay: "collapse",
      events: [
        event.turnStarted({ seq: 10 }),
        { ...plainWarning, scope: threadScope() },
        {
          ...signInWarning,
          scope: threadScope(),
          data: { ...signInWarning.data, mcpSignIn: { server: "linear" } },
        },
        event.commandCompleted({
          seq: 25,
          command: "git status",
          aggregatedOutput: "clean",
          exitCode: 0,
        }),
        event.assistantCompleted({ seq: 30, text: "Checked workspace." }),
        event.turnCompleted({ seq: 40 }),
      ],
      projectionOptions: {
        threadStatus: "idle",
        turnMessageDetail: "full",
      },
    });

    const warningTitles = JSON.stringify(rendered.rows);
    expect(warningTitles).toContain("Plain turn warning");
    expect(warningTitles).not.toContain("sign in again");
  });
});
