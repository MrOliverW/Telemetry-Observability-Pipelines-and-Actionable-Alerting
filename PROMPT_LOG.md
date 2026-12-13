# AI prompt and telemetry audit

## Initial prompt

> Act as a senior Site Reliability Engineer and observability architect. Instrument this web application with structured JSON logging, Prometheus metrics, and actionable alerting. Include timestamp, standard log level, method, normalized route, status, request ID, and error stack traces in logs. Expose a request counter partitioned by method, route, and status; a request-duration histogram; and an active-request gauge at `/metrics`. Provide fast, 800ms slow, and synthetic 500 endpoints. Configure Docker Compose, Prometheus to scrape every five seconds, Alertmanager webhook notifications, and a Grafana RED dashboard. Avoid unbounded metric labels and alerts on momentary or low-traffic noise. Add focused automated tests and a repeatable QA flow that verifies a live alert.

## Audit findings and safeguards

- **Structured logs:** Pino emits one JSON object per line with an ISO-8601 `timestamp`, uppercase `level`, request ID, method, normalized path, status, and duration. Error logs include Pino-serialized stack traces. The `X-Request-ID` value is length- and character-validated; invalid values are replaced with a generated UUID.
- **Metric cardinality:** Method values are normalized to a fixed HTTP verb set, routes come from Express route templates (unknown paths use `unmatched`), and status codes are bounded HTTP status values. No user IDs, request IDs, query strings, or timestamps are metric labels. `/metrics` scrapes are excluded from request metrics to avoid self-observation noise.
- **Actionable alerts:** Error-rate and p95-latency rules use five-minute windows, require at least 0.1 requests per second, and must persist for one minute. Alertmanager sends firing and resolved notifications to a webhook that logs only a compact summary.
- **QA:** `npm test` checks logging, request ID validation, metric output, error stack traces, slow responses, and webhook handling. `./scripts/qa.ps1` exercises the service and waits for `HighErrorRate` to fire; use `docker compose logs app` to inspect webhook delivery.
