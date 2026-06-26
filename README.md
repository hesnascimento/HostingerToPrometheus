# Hostinger to Prometheus

Exporter simples em Bun + Hono + TypeScript que consulta as metricas de VPS da Hostinger e expoe no formato Prometheus em `/metrics`.

## Configuracao

Crie um token em <https://hpanel.hostinger.com/profile/api> e defina as variaveis:

```bash
HOSTINGER_API_TOKEN=seu_token
HOSTINGER_VIRTUAL_MACHINE_IDS=1268054,1268055
PORT=3000
HOSTINGER_METRICS_LOOKBACK_MINUTES=60
```

`HOSTINGER_VIRTUAL_MACHINE_IDS` e opcional. Se omitido, o exporter tenta listar as VPS da conta pela API da Hostinger.

## Rodando

```bash
bun install
bun run dev
```

Endpoint Prometheus:

```text
http://localhost:3000/metrics
```

## Metricas expostas

- `hostinger_vps_cpu_usage_percent`
- `hostinger_vps_ram_usage_bytes`
- `hostinger_vps_disk_space_usage_bytes`
- `hostinger_vps_outgoing_traffic_bytes`
- `hostinger_vps_incoming_traffic_bytes`
- `hostinger_vps_uptime_milliseconds`
- `hostinger_vps_scrape_success`
