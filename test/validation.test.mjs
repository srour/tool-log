import test from "node:test";
import assert from "node:assert/strict";

import { validateIngestPayload } from "../src/validation.mjs";

test("validateIngestPayload normalizes a valid event", () => {
  const event = validateIngestPayload({
    run: {
      id: "run_123",
      sessionId: "session_abc",
      agentName: "codex",
      status: "success",
      startedAt: "2026-03-08T22:00:00.000Z"
    },
    toolCalls: [
      {
        id: "call_1",
        toolName: "bash",
        status: "success",
        startedAt: "2026-03-08T22:00:01.000Z",
        input: { cmd: "ls" },
        output: { stdout: "ok" },
        tags: ["shell", "read-only"]
      }
    ]
  });

  assert.equal(event.run.agentName, "codex");
  assert.equal(event.toolCalls[0].sequence, 0);
  assert.deepEqual(event.toolCalls[0].tags, ["shell", "read-only"]);
});

test("validateIngestPayload rejects invalid payloads", () => {
  assert.throws(
    () =>
      validateIngestPayload({
        run: { id: "x", sessionId: "y", agentName: "z", startedAt: "bad-date" },
        toolCalls: [{ id: "1", toolName: "bash", startedAt: "2026-03-08T22:00:01.000Z" }]
      }),
    /run\.startedAt/
  );
});
