# Observable Web Service

A local Express service demonstrating correlated JSON logs, Prometheus RED metrics, Grafana dashboards, and Alertmanager notifications.

## Run with Docker Compose

```powershell
docker compose up --build -d
```

Services:

- App: http://localhost:3010 (`/healthz`, `/api/fast`, `/api/slow`, `/api/error`, `/metrics`)
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3011 (anonymous local demo; dashboard **Observable Web Service**)
- Alertmanager: http://localhost:9093

Grafana anonymous admin access is intentionally convenient for local demonstration only. Do not expose this Compose setup to an untrusted network.

## Endpoints and telemetry

- `GET /api/fast` returns immediately.
- `GET /api/slow` waits 800ms.
- `GET /api/error` intentionally returns a sanitized 500 and logs the synthetic error stack.
- `GET /metrics` exposes `http_requests_total`, `http_request_duration_seconds`, and `http_active_requests`.
- `POST /alerts` receives Alertmanager notifications and logs a compact alert summary.

Requests return an `X-Request-ID`; a valid caller-supplied ID is preserved, otherwise a UUID is generated. JSON request-completion logs include timestamp, level, request ID, method, normalized route, status, and duration. Scrape traffic and Alertmanager webhook callbacks are excluded from request-rate and latency telemetry. Metrics use only bounded HTTP methods, registered route templates, and status codes as labels.

`HighErrorRate` fires when 5xx responses exceed 5% of traffic over five minutes, traffic is at least 0.1 requests/second, and the condition lasts for one minute. `HighRequestLatency` similarly requires p95 latency above 500ms. Alertmanager forwards firing and resolved alerts to the app webhook.

## Tests and live alert QA

Install dependencies and run focused tests:

```powershell
npm install
npm test
```

With Compose running, run the synthetic QA sequence from PowerShell:

```powershell
./scripts/qa.ps1
```

It checks health and endpoint behavior, injects a sustained mix of successful and failing requests, then waits up to three minutes for `HighErrorRate` to fire and reach Alertmanager. Wait for the alert to resolve before rerunning the script. Inspect webhook delivery with:

```powershell
docker compose logs app
```

## Walkthrough outline

1. Show the service endpoints and the request ID returned with each response.
2. Show JSON request logs, including the stack trace from `/api/error`.
3. Open Prometheus `/targets` and `/rules`, then inspect `/metrics`.
4. Open the Grafana RED dashboard.
5. Run `./scripts/qa.ps1`, show `HighErrorRate` firing in Prometheus/Alertmanager, and show its webhook log in the app.

The AI prompt and audit checklist are recorded in [PROMPT_LOG.md](./PROMPT_LOG.md).
