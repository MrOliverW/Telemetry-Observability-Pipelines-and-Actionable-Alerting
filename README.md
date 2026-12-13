# Observable Web Service

A local Node.js/Express service demonstrating correlated JSON logging, Prometheus RED metrics, Grafana dashboards, and Alertmanager webhook notifications.

## 1. Observability Topology Overview

```text
+-----------------------+      stdout (JSON logs)      +---------------------------+
|                       | ---------------------------> | Docker Compose Logs /     |
|   Express Web App     |                              | Terminal Log Aggregator   |
|   (localhost:3010)    |      GET /metrics (5s)       +---------------------------+
|                       | <--------------------------- +---------------------------+
|  - /api/fast          |                              |        Prometheus         |
|  - /api/slow          |                              |     (localhost:9090)      |
|  - /api/error         |                              +-------------+-------------+
|  - /metrics           |                                            |
|  - /alerts (webhook)  | <---+                     +----------------+----------------+
+-----------------------+     |                     |                                 |
                              |                     v                                 v
                              |       +-------------+-------------+     +-------------+-------------+
                              +------ |       Alertmanager        |     |          Grafana          |
                               POST   |     (localhost:9093)      |     |     (localhost:3011)      |
                              webhook +---------------------------+     +---------------------------+
```

## 2. Prerequisites & Run Guide

### Prerequisites
- Docker Desktop (with Docker Compose v2)
- Node.js 20+ (optional, for running local unit tests outside Docker)
- PowerShell 7+ or Windows PowerShell (for running `./scripts/qa.ps1`)

### Launch the Stack
```powershell
docker compose up --build -d
```

### Service Endpoints & UIs
- **Web Application:** `http://localhost:3010` (`/healthz`, `/api/fast`, `/api/slow`, `/api/error`)
- **Prometheus Metrics Endpoint:** `http://localhost:3010/metrics`
- **Prometheus UI (Targets & Alerts):** `http://localhost:9090` (`/targets`, `/alerts`)
- **Grafana Dashboard:** `http://localhost:3011` (anonymous local demo; dashboard **Observable Web Service**)
- **Alertmanager UI:** `http://localhost:9093`

### Trigger Synthetic Error Load & Live Alert QA
Run the automated QA script in PowerShell while Docker Compose is running:
```powershell
./scripts/qa.ps1
```
This script verifies health and endpoint responses, injects a sustained mix of successful and `500` requests across the evaluation window, and waits for `HighErrorRate` to transition to `FIRING` and deliver a webhook notification to `POST /alerts`. Inspect the structured webhook log delivery via:
```powershell
docker compose logs --tail 25 app
```

*(Optional)* Run unit tests locally:
```powershell
npm install
npm test
```

## 3. AI Disclosure & Prompt Appendix

### AI Tools Used
- **GitHub Copilot (VS Code Agent Mode):** Used to scaffold the Express application, Pino structured logger, Prometheus client instrumentation, Docker Compose stack, Grafana provisioning, and QA automation script.
- **Google Gemini:** Used to perform the pre-deployment telemetry audit, verify cardinality and alerting safeguards, and validate rubric compliance.

### Exact Prompts Submitted
1. **Initial Implementation Prompt (GitHub Copilot):**
   > Act as a senior Site Reliability Engineer (SRE) and observability architect. I need to instrument a web application with structured logging, Prometheus metrics, and automated alerting. The project must include: 1. Web Service (Node.js/Express): Structured JSON Logging (timestamp, level, method, path, status, unique correlation/request ID); Prometheus Metrics (`/metrics` endpoint with HTTP request counter partitioned by method, route, status code; HTTP request duration histogram with p50, p95, p99 latency buckets; active requests gauge); Endpoints (`GET /api/fast`, `GET /api/slow` with 800ms sleep, `GET /api/error` simulating 500 errors). 2. Monitoring & Alerting Infrastructure (Docker Compose): Prometheus scraping `/metrics` every 5s, `alerts.yml` defining `HighErrorRate` (>5% 5xx over 1m) and `HighLatency`, plus Grafana and Alertmanager. Provide the application code, logger middleware, Prometheus scrape config, alerting rule YAML, and `docker-compose.yml` setup.

### AI Output Audit: What Worked vs. What Was Patched
- **What the AI Produced Correctly:**
  - Configured Pino for single-line machine-parseable JSON output with ISO-8601 timestamps, uppercase log levels, and full `err.stack` serialization on 500 errors.
  - Used a true Prometheus `Histogram` (`http_request_duration_seconds`) with explicit latency buckets (`[0.05, 0.1, 0.3, 0.5, 0.8, 1, 2.5, 5]`) rather than averages.
  - Excluded `/metrics` scrapes and `/alerts` webhook callbacks from RED metrics to prevent self-observation skew.
- **Flaws Caught & Patched During Audit:**
  - **High-Cardinality Label Risk:** Ensured `route` labels resolve strictly to registered Express route templates (`req.route?.path`) and collapse all unknown/404 paths to `"unmatched"`, while restricting HTTP verbs to a fixed `allowedMethods` allowlist so arbitrary paths or verbs cannot cause time-series memory explosion.
  - **Correlation ID Validation & Malformed JSON Handling:** Enforced regex validation (`/^[A-Za-z0-9._-]{1,128}$/`) on incoming `X-Request-ID` headers (falling back to `crypto.randomUUID()`) and placed request-ID middleware ahead of `express.json()` so malformed JSON payloads still receive correlation IDs in error logs.
  - **Port Collision & Alert Evaluation Window:** Shifted host port mappings to `3010` (App) and `3011` (Grafana) to avoid local listener conflicts, and required a minimum traffic floor (`0.1 req/s`) plus a `1m` `for` window on `HighErrorRate` and `HighRequestLatency` so single transient errors do not trigger noisy alerts.

*(Full audit notes are also preserved in [PROMPT_LOG.md](./PROMPT_LOG.md).)*

## 4. QA Test Summary

- [x] **1. Structured Logging & Context Verification:**
  - Invoked `/api/fast` (200), `/api/slow` (200, ~800ms), and `/api/error` (500).
  - Verified stdout emits valid single-line JSON containing `timestamp`, `level`, `request_id`, `method`, `path`, `status`, and `duration_ms`.
  - Confirmed `/api/error` logs at `ERROR` level with a complete `err.stack` trace and matching `request_id`.
- [x] **2. Metrics Exposure & Scrape Health:**
  - Verified `http://localhost:3010/metrics` exposes Prometheus `HELP` and `TYPE` metadata along with live counters (`http_requests_total`), histogram buckets (`http_request_duration_seconds_bucket`), and active request gauges (`http_active_requests`).
  - Confirmed in Prometheus (`http://localhost:9090/targets`) that `observable-web-service` is in the **UP** state with healthy 5-second scrapes.
- [x] **3. Alerting Trigger & Synthetic Incident Test:**
  - Executed `./scripts/qa.ps1` to generate sustained `500` traffic against `/api/error`.
  - Observed `HighErrorRate` in Prometheus (`http://localhost:9090/alerts`) transition from **INACTIVE** -> **PENDING** -> **FIRING** once the 1-minute evaluation window elapsed.
  - Verified Alertmanager (`http://localhost:9093`) routed the firing payload to `POST /alerts` and logged the alert summary in the application container.
- [x] **4. Browser Console & Dashboard Health:**
  - Confirmed HTTP `200` and `500` responses in browser DevTools Network tab with `X-Request-ID` response headers present.
  - Verified the Grafana RED dashboard (`http://localhost:3011`) renders real-time Request Rate, Error Rate, and p95 Latency spikes without panel errors.