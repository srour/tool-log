import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { createStore } from "./db.mjs";
import { validateIngestPayload } from "./validation.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public");
const dbPath = process.env.TOOL_LOG_DB_PATH ?? path.join(rootDir, "data", "tool-log.sqlite");
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";

const store = createStore({ dbPath });

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const server = createServer(async (req, res) => {
  try {
    if (!req.url || !req.method) {
      return sendJson(res, 400, { error: "Malformed request" });
    }

    const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);

    if (req.method === "POST" && url.pathname === "/api/tool-calls") {
      const body = await readJsonBody(req);
      const event = validateIngestPayload(body);
      store.writeEvent(event);
      return sendJson(res, 202, { ok: true, runId: event.run.id, toolCallCount: event.toolCalls.length });
    }

    if (req.method === "GET" && url.pathname === "/api/summary") {
      return sendJson(res, 200, store.getSummary());
    }

    if (req.method === "GET" && url.pathname === "/api/runs") {
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), 200);
      return sendJson(res, 200, { runs: store.listRuns(Number.isFinite(limit) ? limit : 50) });
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/runs/")) {
      const runId = decodeURIComponent(url.pathname.replace("/api/runs/", ""));
      const run = store.getRun(runId);
      if (!run) {
        return sendJson(res, 404, { error: "Run not found" });
      }
      return sendJson(res, 200, run);
    }

    if (req.method === "GET") {
      return serveStatic(req, res, url.pathname);
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    return sendJson(res, 400, { error: error instanceof Error ? error.message : "Unknown error" });
  }
});

server.listen(port, host, () => {
  console.log(`tool-log listening on http://${host}:${port}`);
  console.log(`sqlite db: ${dbPath}`);
});

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) {
    throw new Error("Request body is required");
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Request body must be valid JSON");
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(publicDir, safePath));

  if (!filePath.startsWith(publicDir)) {
    return sendJson(res, 403, { error: "Forbidden" });
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return sendJson(res, 404, { error: "Not found" });
  }

  const ext = path.extname(filePath);
  const body = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] ?? "application/octet-stream",
    "Content-Length": body.byteLength
  });
  res.end(body);
}
