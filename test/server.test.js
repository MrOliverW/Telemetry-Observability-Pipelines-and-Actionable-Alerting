const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const pino = require("pino");
const { createApp } = require("../server");

async function startServer(options) {
  const { app } = createApp(options);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

function createLogCapture() {
  const entries = [];
  const logger = pino(
    {
      level: "info",
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: { level: (label) => ({ level: label.toUpperCase() }) },
      serializers: { err: pino.stdSerializers.err },
    },
    { write: (line) => entries.push(JSON.parse(line)) },
  );
  return { logger, entries };
}

test("logs correlated structured requests and rejects invalid request IDs", async (t) => {
  const { logger, entries } = createLogCapture();
  const server = await startServer({ logger });
  t.after(server.close);

  const correlated = await fetch(`${server.baseUrl}/api/fast`, {
    headers: { "x-request-id": "qa-run-42" },
  });
  assert.equal(correlated.headers.get("x-request-id"), "qa-run-42");
  assert.equal(correlated.status, 200);
  await correlated.arrayBuffer();

  const invalid = await fetch(`${server.baseUrl}/api/fast`, {
    headers: { "x-request-id": "bad id" },
  });
  assert.equal(invalid.status, 200);
  const generatedId = invalid.headers.get("x-request-id");
  assert.match(generatedId, /^[0-9a-f-]{36}$/);
  await invalid.arrayBuffer();

  const first = entries.find((entry) => entry.request_id === "qa-run-42");
  assert.ok(first);
  assert.equal(first.timestamp, new Date(first.timestamp).toISOString());
  assert.equal(first.level, "INFO");
  assert.equal(first.method, "GET");
  assert.equal(first.path, "/api/fast");
  assert.equal(first.status, 200);
  assert.equal(typeof first.duration_ms, "number");
});

test("exposes bounded RED metrics, tracks active requests, and logs error stacks", async (t) => {
  const { logger, entries } = createLogCapture();
  const server = await startServer({ logger });
  t.after(server.close);

  const errorResponse = await fetch(`${server.baseUrl}/api/error`);
  assert.equal(errorResponse.status, 500);
  const errorBody = await errorResponse.json();
  assert.ok(errorBody.request_id);
  assert.ok(
    entries.some(
      (entry) =>
        entry.err?.message === "Synthetic error injection" &&
        entry.err.stack.includes("Synthetic error injection"),
    ),
  );

  const metricsResponse = await fetch(`${server.baseUrl}/metrics`);
  assert.equal(metricsResponse.status, 200);
  assert.match(metricsResponse.headers.get("content-type"), /text\/plain/);
  const metrics = await metricsResponse.text();
  assert.match(
    metrics,
    /http_requests_total\{method="GET",route="\/api\/error",status_code="500"\} 1/,
  );
  assert.match(metrics, /http_request_duration_seconds_bucket/);
  assert.match(metrics, /http_active_requests 0/);
  assert.doesNotMatch(metrics, /route="\/metrics"/);
});

test("serves slow requests and accepts compact alert-manager notifications", async (t) => {
  const { logger, entries } = createLogCapture();
  const server = await startServer({ logger });
  t.after(server.close);

  const slowResponse = await fetch(`${server.baseUrl}/api/slow`);
  assert.equal(slowResponse.status, 200);
  assert.equal((await slowResponse.json()).delay_ms, 800);

  const webhookResponse = await fetch(`${server.baseUrl}/alerts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      status: "firing",
      alerts: [
        {
          labels: { alertname: "HighErrorRate", severity: "warning" },
          annotations: { summary: "Elevated server errors" },
        },
      ],
    }),
  });
  assert.equal(webhookResponse.status, 202);
  assert.ok(
    entries.some(
      (entry) =>
        entry.msg === "Prometheus alert notification" &&
        entry.alerts[0].name === "HighErrorRate",
    ),
  );

  const malformedResponse = await fetch(`${server.baseUrl}/alerts`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-request-id": "malformed-alert-body",
    },
    body: "{",
  });
  assert.equal(malformedResponse.status, 400);
  assert.equal(
    malformedResponse.headers.get("x-request-id"),
    "malformed-alert-body",
  );
  assert.ok(
    entries.some(
      (entry) =>
        entry.request_id === "malformed-alert-body" &&
        entry.status === 400 &&
        entry.err?.stack,
    ),
  );

  const metricsResponse = await fetch(`${server.baseUrl}/metrics`);
  const metrics = await metricsResponse.text();
  assert.doesNotMatch(metrics, /route="\/alerts"/);
});
