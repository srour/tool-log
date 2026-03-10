const summaryEl = document.querySelector("#summary");
const runsEl = document.querySelector("#runs");
const detailEl = document.querySelector("#detail");
const detailTitleEl = document.querySelector("#detailTitle");
const refreshButton = document.querySelector("#refreshButton");
const toolCallTemplate = document.querySelector("#toolCallTemplate");

let selectedRunId = null;

refreshButton.addEventListener("click", () => {
  loadDashboard();
});

await loadDashboard();

async function loadDashboard() {
  const [summary, runsResponse] = await Promise.all([
    fetchJson("/api/summary"),
    fetchJson("/api/runs")
  ]);

  renderSummary(summary);
  renderRuns(runsResponse.runs);

  if (!selectedRunId && runsResponse.runs.length > 0) {
    selectedRunId = runsResponse.runs[0].id;
  }

  if (selectedRunId) {
    await loadRun(selectedRunId);
  }
}

async function loadRun(runId) {
  selectedRunId = runId;
  const run = await fetchJson(`/api/runs/${encodeURIComponent(runId)}`);
  renderRunDetail(run);
  highlightSelectedRun();
}

function renderSummary(summary) {
  summaryEl.innerHTML = "";
  const items = [
    ["Runs", summary.total_runs],
    ["Tool calls", summary.total_tool_calls],
    ["Errors", summary.total_errors],
    ["Unique tools", summary.unique_tools]
  ];

  for (const [label, value] of items) {
    const card = document.createElement("div");
    card.className = "stat-card";
    card.innerHTML = `<span>${label}</span><strong>${value}</strong>`;
    summaryEl.append(card);
  }
}

function renderRuns(runs) {
  runsEl.innerHTML = "";

  if (runs.length === 0) {
    runsEl.innerHTML = `<div class="empty">No runs logged yet.</div>`;
    return;
  }

  const wrapper = document.createElement("div");
  wrapper.className = "runs-table-wrap";
  wrapper.innerHTML = `
    <table class="runs-table">
      <thead>
        <tr>
          <th>Agent</th>
          <th>Workflow</th>
          <th>Session</th>
          <th>Calls</th>
          <th>Errors</th>
          <th>Started</th>
          <th>Status</th>
          <th>Preview</th>
        </tr>
      </thead>
      <tbody></tbody>
    </table>
  `;

  const tbody = wrapper.querySelector("tbody");

  for (const run of runs) {
    const row = document.createElement("tr");
    row.className = "run-row";
    row.dataset.runId = run.id;
    row.tabIndex = 0;
    row.innerHTML = `
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(run.agentName)}</strong>
          <span>${escapeHtml(run.source ?? "local")}</span>
        </div>
      </td>
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(run.workflowName ?? run.id)}</strong>
          <span>${escapeHtml(shorten(run.id, 24))}</span>
        </div>
      </td>
      <td class="mono">${escapeHtml(shorten(run.sessionId, 18))}</td>
      <td>${run.toolCallCount}</td>
      <td>${run.errorCount}</td>
      <td>
        <div class="cell-stack">
          <strong>${escapeHtml(formatRelativeDate(run.startedAt))}</strong>
          <span>${escapeHtml(formatDate(run.startedAt))}</span>
        </div>
      </td>
      <td><span class="run-status" data-status="${escapeHtml(run.status)}">${escapeHtml(formatStatus(run.status))}</span></td>
      <td class="run-preview-cell">${escapeHtml(buildRunPreview(run))}</td>
    `;

    row.addEventListener("click", () => loadRun(run.id));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        loadRun(run.id);
      }
    });

    tbody.append(row);
  }

  runsEl.append(wrapper);
}

function renderRunDetail(run) {
  detailTitleEl.textContent = `${run.agentName} • ${run.workflowName ?? run.id}`;
  detailEl.className = "detail";
  detailEl.innerHTML = "";

  const events = buildTimelineEvents(run.toolCalls);

  detailEl.append(buildOverviewSection(run, events));

  if (run.triggerText || run.inputPreview) {
    const prompt = document.createElement("section");
    prompt.className = "detail-block";
    prompt.innerHTML = `<div class="section-head"><h3>Prompt Context</h3></div><pre>${escapeHtml(run.triggerText ?? run.inputPreview)}</pre>`;
    detailEl.append(prompt);
  }

  if (run.sessionStats) {
    detailEl.append(buildSessionStatsSection(run.sessionStats));
  }

  const timeline = document.createElement("section");
  timeline.className = "detail-block";
  timeline.innerHTML = `
    <div class="section-head">
      <h3>Tool Timeline</h3>
      <p>${events.length} events</p>
    </div>
  `;

  const list = document.createElement("div");
  list.className = "timeline";

  for (const event of events) {
    const fragment = toolCallTemplate.content.cloneNode(true);

    fragment.querySelector(".timeline-seq").textContent = `#${event.sequence}`;
    fragment.querySelector(".timeline-time").textContent = event.timeLabel;
    fragment.querySelector(".tool-badge").textContent = event.toolLabel;
    fragment.querySelector(".tool-badge").dataset.status = event.status;
    fragment.querySelector(".tool-phase").textContent = event.phaseLabel;
    fragment.querySelector(".tool-headline").textContent = event.headline;
    fragment.querySelector(".tool-summary").textContent = event.summary;
    fragment.querySelector(".tool-meta").textContent = event.meta;

    const chips = fragment.querySelector(".tool-chips");
    for (const chip of event.chips) {
      const chipEl = document.createElement("span");
      chipEl.className = "chip";
      chipEl.textContent = chip;
      chips.append(chipEl);
    }

    const preview = fragment.querySelector(".tool-preview");
    preview.innerHTML = `
      <div>
        <span>Input</span>
        <pre>${escapeHtml(event.inputPreview)}</pre>
      </div>
      <div>
        <span>Output</span>
        <pre>${escapeHtml(event.outputPreview)}</pre>
      </div>
    `;

    fragment.querySelector(".tool-payload").textContent = JSON.stringify(event.payload, null, 2);
    list.append(fragment);
  }

  timeline.append(list);
  detailEl.append(timeline);
}

function buildOverviewSection(run, events) {
  const section = document.createElement("section");
  section.className = "detail-block";

  const stats = [
    ["Status", formatStatus(run.status), run.status],
    ["Session", shorten(run.sessionId, 24), ""],
    ["Started", formatDate(run.startedAt), ""],
    ["Ended", run.endedAt ? formatDate(run.endedAt) : "In progress", ""],
    ["Errors", `${run.errorCount}`, run.errorCount > 0 ? "error" : "success"],
    ["Events", `${events.length}`, ""]
  ];

  const statsHtml = stats
    .map(
      ([label, value, status]) => `
        <div class="overview-stat">
          <span>${escapeHtml(label)}</span>
          <strong ${status ? `data-status="${escapeHtml(status)}"` : ""}>${escapeHtml(value)}</strong>
        </div>
      `
    )
    .join("");

  section.innerHTML = `
    <div class="section-head">
      <div>
        <h3>Run Overview</h3>
        <p>${escapeHtml(buildRunPreview(run))}</p>
      </div>
      <div class="identity-pill mono">${escapeHtml(run.id)}</div>
    </div>
    <div class="overview-grid">${statsHtml}</div>
  `;

  return section;
}

function buildSessionStatsSection(sessionStats) {
  const section = document.createElement("section");
  section.className = "detail-block";

  const toolRows = sessionStats.tools
    .slice(0, 8)
    .map((tool) => {
      const failureRate = tool.count > 0 ? Math.round((tool.errorCount / tool.count) * 100) : 0;
      return `
        <div class="tool-stat-row">
          <div class="tool-stat-name">
            <strong>${escapeHtml(tool.toolName)}</strong>
            <span>${tool.count} calls</span>
          </div>
          <div class="tool-stat-bar">
            <span style="width: ${Math.max(10, Math.round((tool.count / sessionStats.toolCallCount) * 100))}%"></span>
          </div>
          <div class="tool-stat-meta">
            <span>${tool.averageLatencyMs} ms avg</span>
            <span>${failureRate}% errors</span>
          </div>
        </div>
      `;
    })
    .join("");

  section.innerHTML = `
    <div class="section-head">
      <div>
        <h3>Session Stats</h3>
        <p>Aggregated across ${sessionStats.runCount} runs in session ${escapeHtml(sessionStats.sessionId)}</p>
      </div>
      <div class="identity-pill">${escapeHtml(formatSessionWindow(sessionStats))}</div>
    </div>
    <div class="session-layout">
      <div class="session-metrics">
        <div class="overview-stat">
          <span>Runs</span>
          <strong>${sessionStats.runCount}</strong>
        </div>
        <div class="overview-stat">
          <span>Tool calls</span>
          <strong>${sessionStats.toolCallCount}</strong>
        </div>
        <div class="overview-stat">
          <span>Avg latency</span>
          <strong>${sessionStats.averageLatencyMs} ms</strong>
        </div>
        <div class="overview-stat">
          <span>Error rate</span>
          <strong data-status="${sessionStats.errorCount > 0 ? "error" : "success"}">${formatPercent(sessionStats.errorCount, sessionStats.toolCallCount)}</strong>
        </div>
      </div>
      <div class="session-breakdown">
        <div class="session-status-strip">
          <div><span>Success</span><strong>${sessionStats.successCount}</strong></div>
          <div><span>Running</span><strong>${sessionStats.runningCount}</strong></div>
          <div><span>Errors</span><strong data-status="${sessionStats.errorCount > 0 ? "error" : "success"}">${sessionStats.errorCount}</strong></div>
        </div>
        <div class="tool-stat-list">${toolRows || '<div class="empty">No tool calls recorded for this session yet.</div>'}</div>
      </div>
    </div>
  `;

  return section;
}

function buildTimelineEvents(toolCalls) {
  return toolCalls.map((toolCall) => {
    const hookEvent = toolCall.metadata?.hook_event_name ?? toolCall.metadata?.hookEventName ?? toolCall.toolKind;
    const friendlyType = formatHookLabel(hookEvent);
    const commandPreview = extractCommandPreview(toolCall);
    const toolLabel = toolCall.toolName || friendlyType;
    const headline = commandPreview || buildDefaultHeadline(toolCall, friendlyType);
    const summary = buildEventSummary(toolCall);
    const inputPreview = formatPayloadSnippet(toolCall.input);
    const outputPreview = formatPayloadSnippet(toolCall.output ?? toolCall.errorText ?? toolCall.metadata);

    return {
      sequence: toolCall.sequence,
      timeLabel: formatTime(toolCall.startedAt),
      toolLabel,
      phaseLabel: friendlyType,
      headline,
      summary,
      meta: buildEventMeta(toolCall),
      status: toolCall.status,
      chips: buildEventChips(toolCall, friendlyType),
      inputPreview,
      outputPreview,
      payload: {
        input: toolCall.input,
        output: toolCall.output,
        errorText: toolCall.errorText,
        metadata: toolCall.metadata
      }
    };
  });
}

function buildDefaultHeadline(toolCall, friendlyType) {
  if (friendlyType === "Stop") {
    return "Session completed";
  }

  return [friendlyType, toolCall.toolName].filter(Boolean).join(" ");
}

function buildEventSummary(toolCall) {
  const parts = [];

  if (toolCall.errorText) {
    parts.push(toolCall.errorText);
  }

  const metadataMessage = firstString(
    toolCall.metadata?.message,
    toolCall.metadata?.tool_response?.summary,
    toolCall.output?.summary
  );
  if (metadataMessage) {
    parts.push(metadataMessage);
  }

  const pathPreview = firstString(
    toolCall.input?.path,
    toolCall.input?.file_path,
    toolCall.metadata?.tool_input?.path,
    toolCall.metadata?.tool_input?.file_path
  );
  if (pathPreview) {
    parts.push(pathPreview);
  }

  return shorten(parts[0] ?? "Inspect payload for full request and response details.", 180);
}

function buildEventMeta(toolCall) {
  const parts = [formatDate(toolCall.startedAt)];

  if (toolCall.latencyMs != null) {
    parts.push(`${toolCall.latencyMs} ms`);
  }

  if (toolCall.endedAt && toolCall.endedAt !== toolCall.startedAt) {
    parts.push(`ended ${formatTime(toolCall.endedAt)}`);
  }

  return parts.join(" • ");
}

function buildEventChips(toolCall, friendlyType) {
  const chips = [friendlyType];

  if (toolCall.toolKind && toolCall.toolKind !== friendlyType) {
    chips.push(toolCall.toolKind);
  }

  for (const tag of toolCall.tags ?? []) {
    chips.push(tag);
  }

  return chips.slice(0, 6);
}

function buildRunPreview(run) {
  const preview = run.triggerText ?? run.inputPreview ?? run.sessionId;
  return shorten(preview, 160);
}

function extractCommandPreview(toolCall) {
  const input = toolCall.input;
  const output = toolCall.output;
  const metadata = toolCall.metadata ?? {};

  const command =
    firstString(
      input?.command,
      input?.cmd,
      metadata?.tool_input?.command,
      metadata?.tool_input?.cmd,
      metadata?.command
    ) ?? null;

  if (command) {
    return command;
  }

  const filePath =
    firstString(input?.file_path, input?.path, metadata?.tool_input?.file_path, metadata?.tool_input?.path) ?? null;

  if (filePath) {
    return `${toolCall.toolName} ${filePath}`;
  }

  const summary =
    firstString(output?.summary, metadata?.message, metadata?.tool_response?.summary, metadata?.matcher) ?? null;

  return summary;
}

function formatHookLabel(value) {
  if (!value) {
    return "Tool";
  }

  if (value === "PreToolUse") {
    return "Started";
  }

  if (value === "PostToolUse") {
    return "Finished";
  }

  return value;
}

function highlightSelectedRun() {
  for (const row of document.querySelectorAll(".run-row")) {
    row.classList.toggle("selected", row.dataset.runId === selectedRunId);
  }
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${url}`);
  }
  return response.json();
}

function formatStatus(status) {
  return status[0].toUpperCase() + status.slice(1);
}

function formatDate(value) {
  return new Date(value).toLocaleString();
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function formatRelativeDate(value) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

function formatSessionWindow(sessionStats) {
  return `${formatDate(sessionStats.startedAt)} to ${formatDate(sessionStats.endedAt)}`;
}

function formatPercent(numerator, denominator) {
  if (!denominator) {
    return "0%";
  }

  return `${Math.round((numerator / denominator) * 100)}%`;
}

function formatPayloadSnippet(value) {
  if (value == null) {
    return "No data";
  }

  if (typeof value === "string") {
    return shorten(value, 240);
  }

  return shorten(JSON.stringify(value, null, 2), 240);
}

function shorten(value, limit) {
  return value.length > limit ? `${value.slice(0, limit - 3)}...` : value;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return null;
}

function escapeHtml(value) {
  return `${value}`
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
