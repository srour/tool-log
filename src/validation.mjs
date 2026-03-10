function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isIsoDate(value) {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

function asOptionalString(value, maxLength = 5000) {
  if (value == null) {
    return undefined;
  }
  if (!isNonEmptyString(value)) {
    throw new Error("Expected a non-empty string");
  }
  return value.trim().slice(0, maxLength);
}

function asStatus(value) {
  const allowed = new Set(["queued", "running", "success", "error", "cancelled"]);
  if (!allowed.has(value)) {
    throw new Error(`Invalid status: ${value}`);
  }
  return value;
}

function ensureJsonish(value, fieldName) {
  if (value == null) {
    return undefined;
  }
  try {
    JSON.stringify(value);
    return value;
  } catch {
    throw new Error(`${fieldName} must be JSON-serializable`);
  }
}

export function validateIngestPayload(payload) {
  if (!isObject(payload)) {
    throw new Error("Body must be a JSON object");
  }

  if (!isObject(payload.run)) {
    throw new Error("Body.run is required");
  }

  if (!Array.isArray(payload.toolCalls) || payload.toolCalls.length === 0) {
    throw new Error("Body.toolCalls must be a non-empty array");
  }

  const run = payload.run;
  if (!isNonEmptyString(run.id)) {
    throw new Error("run.id is required");
  }
  if (!isNonEmptyString(run.sessionId)) {
    throw new Error("run.sessionId is required");
  }
  if (!isNonEmptyString(run.agentName)) {
    throw new Error("run.agentName is required");
  }
  if (!isIsoDate(run.startedAt)) {
    throw new Error("run.startedAt must be an ISO date string");
  }

  const normalizedRun = {
    id: run.id.trim(),
    sessionId: run.sessionId.trim(),
    agentName: run.agentName.trim(),
    workflowName: asOptionalString(run.workflowName, 255),
    source: asOptionalString(run.source, 255),
    status: asStatus(run.status ?? "success"),
    startedAt: run.startedAt,
    endedAt: run.endedAt == null ? undefined : ensureIsoOrThrow(run.endedAt, "run.endedAt"),
    triggerText: asOptionalString(run.triggerText, 5000),
    inputPreview: asOptionalString(run.inputPreview, 5000),
    metadata: ensureJsonish(run.metadata, "run.metadata") ?? {}
  };

  const seenToolCallIds = new Set();
  const normalizedToolCalls = payload.toolCalls.map((toolCall, index) => {
    if (!isObject(toolCall)) {
      throw new Error(`toolCalls[${index}] must be an object`);
    }
    if (!isNonEmptyString(toolCall.id)) {
      throw new Error(`toolCalls[${index}].id is required`);
    }
    if (!isNonEmptyString(toolCall.toolName)) {
      throw new Error(`toolCalls[${index}].toolName is required`);
    }
    if (!isIsoDate(toolCall.startedAt)) {
      throw new Error(`toolCalls[${index}].startedAt must be an ISO date string`);
    }
    if (seenToolCallIds.has(toolCall.id)) {
      throw new Error(`Duplicate tool call id: ${toolCall.id}`);
    }
    seenToolCallIds.add(toolCall.id);

    const sequence =
      Number.isInteger(toolCall.sequence) && toolCall.sequence >= 0 ? toolCall.sequence : index;

    return {
      id: toolCall.id.trim(),
      sequence,
      toolName: toolCall.toolName.trim(),
      toolKind: asOptionalString(toolCall.toolKind, 255),
      status: asStatus(toolCall.status ?? "success"),
      startedAt: toolCall.startedAt,
      endedAt:
        toolCall.endedAt == null ? undefined : ensureIsoOrThrow(toolCall.endedAt, `toolCalls[${index}].endedAt`),
      latencyMs:
        toolCall.latencyMs == null ? undefined : ensureInteger(toolCall.latencyMs, `toolCalls[${index}].latencyMs`),
      input: ensureJsonish(toolCall.input, `toolCalls[${index}].input`),
      output: ensureJsonish(toolCall.output, `toolCalls[${index}].output`),
      errorText: asOptionalString(toolCall.errorText, 20000),
      metadata: ensureJsonish(toolCall.metadata, `toolCalls[${index}].metadata`) ?? {},
      tags: normalizeTags(toolCall.tags)
    };
  });

  return { run: normalizedRun, toolCalls: normalizedToolCalls };
}

function ensureIsoOrThrow(value, fieldName) {
  if (!isIsoDate(value)) {
    throw new Error(`${fieldName} must be an ISO date string`);
  }
  return value;
}

function ensureInteger(value, fieldName) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative integer`);
  }
  return value;
}

function normalizeTags(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 32);
}
