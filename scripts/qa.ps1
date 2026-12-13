$ErrorActionPreference = "Stop"
$baseUrl = "http://localhost:3010"
$prometheusUrl = "http://localhost:9090"
$alertmanagerUrl = "http://localhost:9093"

Invoke-RestMethod "$baseUrl/healthz" | Out-Host
Invoke-RestMethod "$baseUrl/api/fast" | Out-Host
Invoke-RestMethod "$baseUrl/api/slow" | Out-Host

$existingAlerts = @(Invoke-RestMethod "$alertmanagerUrl/api/v2/alerts")
if (@($existingAlerts | Where-Object {
    $_.labels.alertname -eq "HighErrorRate"
}).Count -gt 0) {
    throw "HighErrorRate is already active. Wait for it to resolve before rerunning QA."
}

$testStartedUtc = (Get-Date).ToUniversalTime()
for ($i = 1; $i -le 60; $i++) {
    if ($i % 5 -eq 0) {
        try {
            Invoke-RestMethod "$baseUrl/api/error" | Out-Null
        } catch {
            Write-Host "Synthetic 500 injected ($i/60)"
        }
    } else {
        Invoke-RestMethod "$baseUrl/api/fast" | Out-Null
    }
    Start-Sleep -Seconds 1
}

$deadline = (Get-Date).AddSeconds(180)
$delivered = $false
$webhookLogged = $false
$webhookRecord = $null
while ((Get-Date) -lt $deadline) {
    $result = Invoke-RestMethod "$prometheusUrl/api/v1/alerts"
    $firing = @($result.data.alerts | Where-Object {
        $_.labels.alertname -eq "HighErrorRate" -and $_.state -eq "firing"
    }).Count -gt 0
    $activeAlerts = @(Invoke-RestMethod "$alertmanagerUrl/api/v2/alerts")
    $delivered = @($activeAlerts | Where-Object {
        $_.labels.alertname -eq "HighErrorRate"
    }).Count -gt 0
    $webhookRecord = docker compose logs --since 15m app 2>$null |
        Select-String '"alert_status":"firing".*"HighErrorRate"' |
        Select-Object -Last 1
    $webhookLogged = $false
    if ($webhookRecord -and $webhookRecord.Line -match '"timestamp":"([^"]+)"') {
        $webhookTime = [DateTimeOffset]::Parse($Matches[1]).UtcDateTime
        $webhookLogged = $webhookTime -ge $testStartedUtc
    }
    if ($firing -and $delivered -and $webhookLogged) {
        break
    }
    Start-Sleep -Seconds 5
}

if (-not $firing -or -not $delivered -or -not $webhookLogged) {
    throw "HighErrorRate did not fire, reach Alertmanager, and log its webhook within 180 seconds."
}

Write-Host "HighErrorRate is firing and active in Alertmanager. Webhook delivery:"
Write-Output $webhookRecord.Line
