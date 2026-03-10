# Tool Log

`tool-log` is a small local service for agentic workflows. An agent runtime can `POST` tool call metadata to the service, and the user can inspect runs and tool calls in a browser.

Current scope:

- Single user
- Local SQLite storage
- Local web UI
- Append or upsert run snapshots from Claude, Codex, or another agent runtime

## Run

```bash
npm start
```

Or from the repo root:

```bash
./start.sh
```

The server starts on `http://127.0.0.1:3000` by default.

Environment variables:

- `PORT`: HTTP port
- `HOST`: bind host
- `TOOL_LOG_DB_PATH`: override the SQLite file location

## Event contract

The ingestion endpoint is:

```text
POST /api/tool-calls
Content-Type: application/json
```

Example payload:

```json
{
  "run": {
    "id": "run_2026_03_08_001",
    "sessionId": "session_local_001",
    "agentName": "codex",
    "workflowName": "bugfix-loop",
    "source": "local-cli",
    "status": "success",
    "startedAt": "2026-03-08T21:15:00.000Z",
    "endedAt": "2026-03-08T21:15:32.000Z",
    "triggerText": "create a service that can be used in agentic workflows to log all agentic tool calls",
    "inputPreview": "single-user prototype",
    "metadata": {
      "model": "gpt-5-codex"
    }
  },
  "toolCalls": [
    {
      "id": "call_001",
      "sequence": 0,
      "toolName": "exec_command",
      "toolKind": "terminal",
      "status": "success",
      "startedAt": "2026-03-08T21:15:01.000Z",
      "endedAt": "2026-03-08T21:15:03.000Z",
      "latencyMs": 2000,
      "input": {
        "cmd": "ls -la"
      },
      "output": {
        "stdout": "..."
      },
      "metadata": {
        "sandbox": "workspace-write"
      },
      "tags": ["shell", "read-only"]
    }
  ]
}
```

Notes:

- `run.id` is the stable primary key for a run.
- `toolCalls[].id` is the stable primary key for a tool call.
- Posting the same IDs again updates the stored rows. That lets an agent send partial state first and richer state later.
- Status values are `queued`, `running`, `success`, `error`, or `cancelled`.

## Read APIs

- `GET /api/summary`
- `GET /api/runs`
- `GET /api/runs/:runId`

## Example ingestion

```bash
curl -X POST http://127.0.0.1:3000/api/tool-calls \
  -H 'content-type: application/json' \
  -d @example-event.json
```

Then open `http://127.0.0.1:3000`.

## Design notes

- The backend uses only Node built-ins, including `node:sqlite`, so there are no runtime dependencies to install.
- The UI is intentionally simple: recent runs on the left, selected run details below, and raw payload sections for inspection.
- Multi-user support can be added later by introducing a `user_id` dimension on `runs` and `tool_calls`, then filtering API reads by authenticated user.
