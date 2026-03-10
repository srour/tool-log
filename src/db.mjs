import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function normalizeTags(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => `${item}`.trim())
    .filter(Boolean)
    .slice(0, 32);
}

export function createStore({ dbPath }) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      workflow_name TEXT,
      source TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      trigger_text TEXT,
      input_preview TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tool_calls (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      tool_name TEXT NOT NULL,
      tool_kind TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      latency_ms INTEGER,
      input_json TEXT,
      output_json TEXT,
      error_text TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tool_call_tags (
      tool_call_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (tool_call_id, tag),
      FOREIGN KEY (tool_call_id) REFERENCES tool_calls(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_session_id ON runs(session_id);
    CREATE INDEX IF NOT EXISTS idx_tool_calls_run_sequence ON tool_calls(run_id, sequence);
    CREATE INDEX IF NOT EXISTS idx_tool_calls_tool_name ON tool_calls(tool_name);
    CREATE INDEX IF NOT EXISTS idx_tool_calls_started_at ON tool_calls(started_at DESC);
  `);

  const insertRun = db.prepare(`
    INSERT INTO runs (
      id, session_id, agent_name, workflow_name, source, status,
      started_at, ended_at, trigger_text, input_preview, metadata_json,
      created_at, updated_at
    ) VALUES (
      @id, @session_id, @agent_name, @workflow_name, @source, @status,
      @started_at, @ended_at, @trigger_text, @input_preview, @metadata_json,
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
    ON CONFLICT(id) DO UPDATE SET
      session_id = excluded.session_id,
      agent_name = excluded.agent_name,
      workflow_name = excluded.workflow_name,
      source = excluded.source,
      status = excluded.status,
      started_at = excluded.started_at,
      ended_at = excluded.ended_at,
      trigger_text = excluded.trigger_text,
      input_preview = excluded.input_preview,
      metadata_json = excluded.metadata_json,
      updated_at = CURRENT_TIMESTAMP
  `);

  const insertToolCall = db.prepare(`
    INSERT INTO tool_calls (
      id, run_id, sequence, tool_name, tool_kind, status,
      started_at, ended_at, latency_ms, input_json, output_json,
      error_text, metadata_json, created_at
    ) VALUES (
      @id, @run_id, @sequence, @tool_name, @tool_kind, @status,
      @started_at, @ended_at, @latency_ms, @input_json, @output_json,
      @error_text, @metadata_json, CURRENT_TIMESTAMP
    )
    ON CONFLICT(id) DO UPDATE SET
      run_id = excluded.run_id,
      sequence = excluded.sequence,
      tool_name = excluded.tool_name,
      tool_kind = excluded.tool_kind,
      status = excluded.status,
      started_at = excluded.started_at,
      ended_at = excluded.ended_at,
      latency_ms = excluded.latency_ms,
      input_json = excluded.input_json,
      output_json = excluded.output_json,
      error_text = excluded.error_text,
      metadata_json = excluded.metadata_json
  `);

  const deleteTags = db.prepare(`DELETE FROM tool_call_tags WHERE tool_call_id = ?`);
  const insertTag = db.prepare(`INSERT OR IGNORE INTO tool_call_tags (tool_call_id, tag) VALUES (?, ?)`);

  const listRunsStmt = db.prepare(`
    SELECT
      r.id,
      r.session_id,
      r.agent_name,
      r.workflow_name,
      r.source,
      r.status,
      r.started_at,
      r.ended_at,
      r.trigger_text,
      r.input_preview,
      r.metadata_json,
      COUNT(tc.id) AS tool_call_count,
      COALESCE(SUM(CASE WHEN tc.status = 'error' THEN 1 ELSE 0 END), 0) AS error_count
    FROM runs r
    LEFT JOIN tool_calls tc ON tc.run_id = r.id
    GROUP BY r.id
    ORDER BY datetime(r.started_at) DESC
    LIMIT ?
  `);

  const getRunStmt = db.prepare(`
    SELECT
      r.id,
      r.session_id,
      r.agent_name,
      r.workflow_name,
      r.source,
      r.status,
      r.started_at,
      r.ended_at,
      r.trigger_text,
      r.input_preview,
      r.metadata_json,
      COUNT(tc.id) AS tool_call_count,
      COALESCE(SUM(CASE WHEN tc.status = 'error' THEN 1 ELSE 0 END), 0) AS error_count
    FROM runs r
    LEFT JOIN tool_calls tc ON tc.run_id = r.id
    WHERE r.id = ?
    GROUP BY r.id
  `);

  const listToolCallsStmt = db.prepare(`
    SELECT
      tc.*,
      COALESCE(json_group_array(tct.tag), '[]') AS tags_json
    FROM tool_calls tc
    LEFT JOIN tool_call_tags tct ON tct.tool_call_id = tc.id
    WHERE tc.run_id = ?
    GROUP BY tc.id
    ORDER BY tc.sequence ASC
  `);

  const getSessionSummaryStmt = db.prepare(`
    SELECT
      r.session_id,
      COUNT(DISTINCT r.id) AS run_count,
      COUNT(tc.id) AS tool_call_count,
      COALESCE(SUM(CASE WHEN tc.status = 'error' THEN 1 ELSE 0 END), 0) AS error_count,
      COALESCE(SUM(CASE WHEN tc.status = 'success' THEN 1 ELSE 0 END), 0) AS success_count,
      COALESCE(SUM(CASE WHEN tc.status = 'running' THEN 1 ELSE 0 END), 0) AS running_count,
      COALESCE(AVG(tc.latency_ms), 0) AS average_latency_ms,
      MIN(r.started_at) AS started_at,
      MAX(COALESCE(r.ended_at, r.started_at)) AS ended_at
    FROM runs r
    LEFT JOIN tool_calls tc ON tc.run_id = r.id
    WHERE r.session_id = ?
    GROUP BY r.session_id
  `);

  const listSessionToolsStmt = db.prepare(`
    SELECT
      tc.tool_name,
      COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN tc.status = 'error' THEN 1 ELSE 0 END), 0) AS error_count,
      COALESCE(AVG(tc.latency_ms), 0) AS average_latency_ms
    FROM tool_calls tc
    INNER JOIN runs r ON r.id = tc.run_id
    WHERE r.session_id = ?
    GROUP BY tc.tool_name
    ORDER BY count DESC, tc.tool_name ASC
  `);

  const getSummaryStmt = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM runs) AS total_runs,
      (SELECT COUNT(*) FROM tool_calls) AS total_tool_calls,
      (SELECT COUNT(*) FROM tool_calls WHERE status = 'error') AS total_errors,
      (
        SELECT COUNT(DISTINCT tool_name)
        FROM tool_calls
      ) AS unique_tools
  `);

  function writeEvent(event) {
    db.exec("BEGIN");

    try {
      insertRun.run({
        id: event.run.id,
        session_id: event.run.sessionId,
        agent_name: event.run.agentName,
        workflow_name: event.run.workflowName ?? null,
        source: event.run.source ?? null,
        status: event.run.status,
        started_at: event.run.startedAt,
        ended_at: event.run.endedAt ?? null,
        trigger_text: event.run.triggerText ?? null,
        input_preview: event.run.inputPreview ?? null,
        metadata_json: JSON.stringify(event.run.metadata ?? {})
      });

      for (const toolCall of event.toolCalls) {
        insertToolCall.run({
          id: toolCall.id,
          run_id: event.run.id,
          sequence: toolCall.sequence,
          tool_name: toolCall.toolName,
          tool_kind: toolCall.toolKind ?? null,
          status: toolCall.status,
          started_at: toolCall.startedAt,
          ended_at: toolCall.endedAt ?? null,
          latency_ms: toolCall.latencyMs ?? null,
          input_json: toolCall.input == null ? null : JSON.stringify(toolCall.input),
          output_json: toolCall.output == null ? null : JSON.stringify(toolCall.output),
          error_text: toolCall.errorText ?? null,
          metadata_json: JSON.stringify(toolCall.metadata ?? {})
        });

        deleteTags.run(toolCall.id);
        for (const tag of normalizeTags(toolCall.tags)) {
          insertTag.run(toolCall.id, tag);
        }
      }

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    writeEvent,
    listRuns(limit = 50) {
      return listRunsStmt.all(limit).map(parseRunRow);
    },
    getRun(runId) {
      const run = getRunStmt.get(runId);
      if (!run) {
        return null;
      }

      const parsedRun = parseRunRow(run);
      const sessionSummary = getSessionSummaryStmt.get(parsedRun.sessionId);

      return {
        ...parsedRun,
        toolCalls: listToolCallsStmt.all(runId).map(parseToolCallRow),
        sessionStats: sessionSummary
          ? {
              sessionId: sessionSummary.session_id,
              runCount: sessionSummary.run_count,
              toolCallCount: sessionSummary.tool_call_count,
              errorCount: sessionSummary.error_count,
              successCount: sessionSummary.success_count,
              runningCount: sessionSummary.running_count,
              averageLatencyMs: Math.round(sessionSummary.average_latency_ms || 0),
              startedAt: sessionSummary.started_at,
              endedAt: sessionSummary.ended_at,
              tools: listSessionToolsStmt.all(parsedRun.sessionId).map((row) => ({
                toolName: row.tool_name,
                count: row.count,
                errorCount: row.error_count,
                averageLatencyMs: Math.round(row.average_latency_ms || 0)
              }))
            }
          : null
      };
    },
    getSummary() {
      return getSummaryStmt.get();
    }
  };
}

function parseRunRow(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    agentName: row.agent_name,
    workflowName: row.workflow_name,
    source: row.source,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    triggerText: row.trigger_text,
    inputPreview: row.input_preview,
    metadata: safeParse(row.metadata_json, {}),
    toolCallCount: row.tool_call_count,
    errorCount: row.error_count
  };
}

function parseToolCallRow(row) {
  return {
    id: row.id,
    runId: row.run_id,
    sequence: row.sequence,
    toolName: row.tool_name,
    toolKind: row.tool_kind,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    latencyMs: row.latency_ms,
    input: safeParse(row.input_json, null),
    output: safeParse(row.output_json, null),
    errorText: row.error_text,
    metadata: safeParse(row.metadata_json, {}),
    tags: safeParse(row.tags_json, []).filter(Boolean)
  };
}

function safeParse(value, fallback) {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
