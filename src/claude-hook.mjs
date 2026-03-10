import path from "node:path";

const TOOL_LOG_URL = process.env.TOOL_LOG_URL ?? "http://127.0.0.1:3000";

main().catch((error) => {
  console.error(`[tool-log] hook adapter error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
});

async function main() {
  const rawText = await readStdin();
  const payload = rawText.trim() ? safeParseJson(rawText) : {};
  const now = new Date().toISOString();

  const hookEvent =
    firstString(
      payload.hook_event_name,
      payload.hookEventName,
      payload.hookEvent,
      process.env.CLAUDE_HOOK_EVENT_NAME
    ) ?? "Unknown";

  const sessionId =
    firstString(payload.session_id, payload.sessionId, process.env.CLAUDE_SESSION_ID) ??
    `claude-session-${new Date().toISOString().slice(0, 10)}`;

  const cwd = firstString(payload.cwd, payload.working_directory, process.cwd());
  const startedAt = firstString(payload.timestamp, payload.started_at, payload.startedAt, now) ?? now;
  const toolName = firstString(payload.tool_name, payload.toolName, payload.matcher, hookEvent) ?? hookEvent;
  const toolUseId =
    firstString(payload.tool_use_id, payload.toolUseID, payload.id) ??
    `${sessionId}:${hookEvent}:${toolName}:${startedAt}`;

  const run = {
    id: sessionId,
    sessionId,
    agentName: "claude-code",
    workflowName: cwd ? path.basename(cwd) : "claude-session",
    source: "claude-code-hook",
    status: deriveRunStatus(hookEvent, payload),
    startedAt,
    endedAt: hookEvent === "Stop" ? now : undefined,
    triggerText: firstString(payload.prompt, payload.user_prompt, payload.task),
    inputPreview: truncate(JSON.stringify(firstDefined(payload.tool_input, payload.input, payload.parameters) ?? "")),
    metadata: {
      cwd,
      hookEvent,
      raw: payload
    }
  };

  const toolCall = {
    id: toolUseId,
    sequence: firstInteger(payload.sequence, payload.tool_sequence) ?? 0,
    toolName,
    toolKind: hookEvent,
    status: deriveToolStatus(hookEvent, payload),
    startedAt,
    endedAt: hookEvent === "PreToolUse" ? undefined : maxIsoTimestamp(startedAt, now),
    latencyMs: firstInteger(payload.duration_ms, payload.durationMs, payload.elapsedTimeMs),
    input: firstDefined(payload.tool_input, payload.input, payload.parameters),
    output: firstDefined(payload.tool_response, payload.output, payload.response),
    errorText: firstString(payload.error, payload.stderr, payload.message),
    metadata: payload,
    tags: [hookEvent, toolName]
  };

  await fetch(`${TOOL_LOG_URL}/api/tool-calls`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({ run, toolCalls: [toolCall] })
  }).catch((error) => {
    console.error(`[tool-log] post failed: ${error instanceof Error ? error.message : String(error)}`);
  });
}

async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) {
    data += chunk;
  }
  return data;
}

function deriveRunStatus(hookEvent, payload) {
  if (hookEvent === "PreToolUse") {
    return "running";
  }
  if (hasError(payload)) {
    return "error";
  }
  return "success";
}

function deriveToolStatus(hookEvent, payload) {
  if (hookEvent === "PreToolUse") {
    return "running";
  }
  if (hasError(payload)) {
    return "error";
  }
  return "success";
}

function hasError(payload) {
  return Boolean(payload.error || payload.is_error || payload.permission_denial || payload.stderr);
}

function safeParseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return { rawText: value };
  }
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return undefined;
}

function firstInteger(...values) {
  for (const value of values) {
    if (Number.isInteger(value) && value >= 0) {
      return value;
    }
  }
  return undefined;
}

function truncate(value, length = 5000) {
  return value.length > length ? `${value.slice(0, length)}...` : value;
}

function maxIsoTimestamp(a, b) {
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}
