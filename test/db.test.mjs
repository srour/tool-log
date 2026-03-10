import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { createStore } from "../src/db.mjs";
import { validateIngestPayload } from "../src/validation.mjs";

test("store writes and reads a run with tool calls", () => {
  const dbPath = path.join(process.cwd(), "data", `test-${Date.now()}.sqlite`);
  const store = createStore({ dbPath });
  const event = validateIngestPayload({
    run: {
      id: "run_test",
      sessionId: "session_test",
      agentName: "claude",
      workflowName: "integration",
      status: "success",
      startedAt: "2026-03-08T22:00:00.000Z"
    },
    toolCalls: [
      {
        id: "call_test_1",
        sequence: 0,
        toolName: "web.search",
        toolKind: "web",
        status: "error",
        startedAt: "2026-03-08T22:00:01.000Z",
        latencyMs: 500,
        errorText: "timeout",
        tags: ["network"]
      }
    ]
  });

  store.writeEvent(event);

  const summary = store.getSummary();
  assert.equal(summary.total_runs, 1);
  assert.equal(summary.total_tool_calls, 1);
  assert.equal(summary.total_errors, 1);

  const run = store.getRun("run_test");
  assert.equal(run.agentName, "claude");
  assert.equal(run.toolCalls.length, 1);
  assert.equal(run.toolCalls[0].toolName, "web.search");
  assert.deepEqual(run.toolCalls[0].tags, ["network"]);
});

test("run detail includes aggregated session stats across related runs", () => {
  const dbPath = path.join(process.cwd(), "data", `test-${Date.now()}-session.sqlite`);
  const store = createStore({ dbPath });

  store.writeEvent(
    validateIngestPayload({
      run: {
        id: "run_session_1",
        sessionId: "session_aggregate",
        agentName: "codex",
        workflowName: "ux-pass",
        status: "success",
        startedAt: "2026-03-09T10:00:00.000Z",
        endedAt: "2026-03-09T10:02:00.000Z"
      },
      toolCalls: [
        {
          id: "call_session_1",
          sequence: 0,
          toolName: "functions.exec_command",
          toolKind: "commentary",
          status: "success",
          startedAt: "2026-03-09T10:00:10.000Z",
          endedAt: "2026-03-09T10:00:11.000Z",
          latencyMs: 1000
        }
      ]
    })
  );

  store.writeEvent(
    validateIngestPayload({
      run: {
        id: "run_session_2",
        sessionId: "session_aggregate",
        agentName: "codex",
        workflowName: "ux-pass",
        status: "error",
        startedAt: "2026-03-09T10:05:00.000Z",
        endedAt: "2026-03-09T10:07:00.000Z"
      },
      toolCalls: [
        {
          id: "call_session_2",
          sequence: 0,
          toolName: "functions.exec_command",
          toolKind: "commentary",
          status: "error",
          startedAt: "2026-03-09T10:05:10.000Z",
          endedAt: "2026-03-09T10:05:12.000Z",
          latencyMs: 2000,
          errorText: "non-zero exit"
        },
        {
          id: "call_session_3",
          sequence: 1,
          toolName: "functions.apply_patch",
          toolKind: "commentary",
          status: "success",
          startedAt: "2026-03-09T10:06:00.000Z",
          endedAt: "2026-03-09T10:06:01.500Z",
          latencyMs: 1500
        }
      ]
    })
  );

  const run = store.getRun("run_session_2");

  assert.equal(run.sessionStats.sessionId, "session_aggregate");
  assert.equal(run.sessionStats.runCount, 2);
  assert.equal(run.sessionStats.toolCallCount, 3);
  assert.equal(run.sessionStats.errorCount, 1);
  assert.equal(run.sessionStats.successCount, 2);
  assert.equal(run.sessionStats.runningCount, 0);
  assert.equal(run.sessionStats.averageLatencyMs, 1500);
  assert.equal(run.sessionStats.startedAt, "2026-03-09T10:00:00.000Z");
  assert.equal(run.sessionStats.endedAt, "2026-03-09T10:07:00.000Z");
  assert.deepEqual(run.sessionStats.tools, [
    {
      toolName: "functions.exec_command",
      count: 2,
      errorCount: 1,
      averageLatencyMs: 1500
    },
    {
      toolName: "functions.apply_patch",
      count: 1,
      errorCount: 0,
      averageLatencyMs: 1500
    }
  ]);
});
