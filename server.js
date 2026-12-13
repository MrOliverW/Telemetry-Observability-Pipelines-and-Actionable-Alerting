const { randomUUID } = require("node:crypto");
const express = require("express");
const pino = require("pino");
const { Counter, Gauge, Histogram, Registry } = require("@prometheus-io/client");

const requestIdPattern = /^[A-Za-z0-9._-]{1,128}$/;
const allowedMethods = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
]);

function createLogger(stream = process.stdout, level = "info") {
  return pino(
    {
      level,
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: {
        level: (label) => ({ level: label.toUpperCase() }),
      },
      serializers: {
        err: pino.stdSerializers.err,
      },
    },
    stream,
  );
}

function createApp({ logger = createLogger(), registry = new Registry() } = {}) {
  const app = express();
  const requestsTotal = new Counter({
    name: "http_requests_total",
    help: "Total HTTP requests, excluding metrics scrapes and alert webhooks.",
    labelNames: ["method", "route", "status_code"],
    registers: [registry],
  });
  const requestDuration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration in seconds, excluding metrics scrapes and alert webhooks.",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.05, 0.1, 0.3, 0.5, 0.8, 1, 2.5, 5],
    registers: [registry],
  });
  const activeRequests = new Gauge({
    name: "http_active_requests",
    help: "Number of HTTP requests currently being served, excluding metrics scrapes.",
    registers: [registry],
  });

  app.use((req, res, next) => {
    if (req.path === "/metrics") {
      return next();
    }

    const suppliedId = req.get("x-request-id");
    req.id =
      suppliedId && requestIdPattern.test(suppliedId)
        ? suppliedId
        : randomUUID();
    res.set("X-Request-ID", req.id);

    const method = allowedMethods.has(req.method) ? req.method : "OTHER";
    const startedAt = process.hrtime.bigint();
    let completed = false;
    activeRequests.inc();

    const completeRequest = () => {
      if (completed) {
        return;
      }
      completed = true;
      activeRequests.dec();

      const elapsedSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      const routePath =
        typeof req.route?.path === "string" ? req.route.path : "unmatched";
      const route = `${req.baseUrl}${routePath}` || "/";
      const statusCode = String(res.statusCode);
      const labels = { method, route, status_code: statusCode };
      if (route !== "/alerts") {
        requestsTotal.inc(labels);
        requestDuration.observe(labels, elapsedSeconds);
      }

      const level =
        res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";
      logger[level](
        {
          request_id: req.id,
          method,
          path: route,
          status: res.statusCode,
          duration_ms: Number((elapsedSeconds * 1000).toFixed(2)),
        },
        "HTTP request completed",
      );
    };

    res.once("finish", completeRequest);
    res.once("close", completeRequest);
    next();
  });

  app.use(express.json({ limit: "32kb" }));

  app.get("/healthz", (req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/fast", (req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/slow", (req, res) => {
    setTimeout(() => res.json({ status: "ok", delay_ms: 800 }), 800);
  });

  app.get("/api/error", (req, res, next) => {
    next(new Error("Synthetic error injection"));
  });

  app.post("/alerts", (req, res) => {
    const { status, alerts } = req.body ?? {};
    if (
      !["firing", "resolved"].includes(status) ||
      !Array.isArray(alerts)
    ) {
      return res.status(400).json({ error: "Invalid alert notification" });
    }

    const summaries = alerts.map((alert) => ({
      name: alert?.labels?.alertname ?? "unknown",
      severity: alert?.labels?.severity ?? "unknown",
      summary: alert?.annotations?.summary ?? "",
    }));
    logger[status === "firing" ? "warn" : "info"](
      { alert_status: status, alerts: summaries },
      "Prometheus alert notification",
    );
    res.status(202).json({ status: "accepted" });
  });

  app.get("/metrics", async (req, res) => {
    res.set("Content-Type", registry.contentType);
    res.end(await registry.metrics());
  });

  app.use((req, res) => {
    res.status(404).json({ error: "Not Found", request_id: req.id });
  });

  app.use((err, req, res, next) => {
    const statusCode =
      Number.isInteger(err.status) && err.status >= 400 && err.status <= 599
        ? err.status
        : 500;
    logger.error(
      {
        err,
        request_id: req.id,
        method: req.method,
        path: req.path,
        status: statusCode,
      },
      "Request failed",
    );

    if (res.headersSent) {
      return next(err);
    }
    res.status(statusCode).json({
      error: statusCode >= 500 ? "Internal Server Error" : "Bad Request",
      request_id: req.id,
    });
  });

  return { app, registry };
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 3000);
  const { app } = createApp();
  app.listen(port, "0.0.0.0", () => {
    createLogger().info({ port }, "HTTP server listening");
  });
}

module.exports = { createApp, createLogger };
