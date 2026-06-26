import { Hono } from "hono";

type HostingerMetricsResource = {
  unit?: string;
  usage?: Record<string, number>;
};

type HostingerMetricsCollection = {
  cpu_usage?: HostingerMetricsResource | null;
  ram_usage?: HostingerMetricsResource | null;
  disk_space?: HostingerMetricsResource | null;
  outgoing_traffic?: HostingerMetricsResource | null;
  incoming_traffic?: HostingerMetricsResource | null;
  uptime?: HostingerMetricsResource | null;
};

type MetricDefinition = {
  sourceKey: keyof HostingerMetricsCollection;
  name: string;
  help: string;
};

const HOSTINGER_API_BASE_URL =
  Bun.env.HOSTINGER_API_BASE_URL ?? "https://developers.hostinger.com";
const HOSTINGER_API_TOKEN = Bun.env.HOSTINGER_API_TOKEN;
const PORT = Number(Bun.env.PORT ?? 3000);
const METRICS_LOOKBACK_MINUTES = Number(
  Bun.env.HOSTINGER_METRICS_LOOKBACK_MINUTES ?? 60,
);

const METRIC_DEFINITIONS: MetricDefinition[] = [
  {
    sourceKey: "cpu_usage",
    name: "hostinger_vps_cpu_usage_percent",
    help: "Hostinger VPS CPU usage in percent.",
  },
  {
    sourceKey: "ram_usage",
    name: "hostinger_vps_ram_usage_bytes",
    help: "Hostinger VPS RAM usage in bytes.",
  },
  {
    sourceKey: "disk_space",
    name: "hostinger_vps_disk_space_usage_bytes",
    help: "Hostinger VPS disk space usage in bytes.",
  },
  {
    sourceKey: "outgoing_traffic",
    name: "hostinger_vps_outgoing_traffic_bytes",
    help: "Hostinger VPS outgoing traffic in bytes.",
  },
  {
    sourceKey: "incoming_traffic",
    name: "hostinger_vps_incoming_traffic_bytes",
    help: "Hostinger VPS incoming traffic in bytes.",
  },
  {
    sourceKey: "uptime",
    name: "hostinger_vps_uptime_milliseconds",
    help: "Hostinger VPS uptime in milliseconds.",
  },
];

const app = new Hono();

app.get("/", (c) => c.text("Hostinger to Prometheus exporter\n"));

app.get("/metrics", async (c) => {
  try {
    const metrics = await collectPrometheusMetrics();

    return c.text(metrics, 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";

    return c.text(`# Hostinger exporter error: ${message}\n`, 500, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    });
  }
});

async function collectPrometheusMetrics(): Promise<string> {
  ensureToken();

  const virtualMachineIds = await getVirtualMachineIds();
  const { dateFrom, dateTo } = getMetricsDateRange();
  const lines = [
    "# HELP hostinger_vps_scrape_success Whether the Hostinger scrape succeeded.",
    "# TYPE hostinger_vps_scrape_success gauge",
    "hostinger_vps_scrape_success 1",
  ];

  for (const definition of METRIC_DEFINITIONS) {
    lines.push(`# HELP ${definition.name} ${definition.help}`);
    lines.push(`# TYPE ${definition.name} gauge`);
  }

  for (const virtualMachineId of virtualMachineIds) {
    const collection = await getHostingerMetrics(
      virtualMachineId,
      dateFrom,
      dateTo,
    );

    for (const definition of METRIC_DEFINITIONS) {
      const sample = latestSample(collection[definition.sourceKey]);

      if (!sample) {
        continue;
      }

      const labels = formatLabels({ virtual_machine_id: virtualMachineId });
      lines.push(
        `${definition.name}${labels} ${sample.value} ${sample.timestampMs}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

async function getVirtualMachineIds(): Promise<string[]> {
  const configuredIds = (Bun.env.HOSTINGER_VIRTUAL_MACHINE_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  if (configuredIds.length > 0) {
    return configuredIds;
  }

  const response = await hostingerFetch("/api/vps/v1/virtual-machines");
  const payload = await response.json();
  const ids = extractVirtualMachineIds(payload);

  if (ids.length === 0) {
    throw new Error(
      "No VPS IDs found. Set HOSTINGER_VIRTUAL_MACHINE_IDS with comma-separated IDs.",
    );
  }

  return ids;
}

async function getHostingerMetrics(
  virtualMachineId: string,
  dateFrom: string,
  dateTo: string,
): Promise<HostingerMetricsCollection> {
  const params = new URLSearchParams({
    date_from: dateFrom,
    date_to: dateTo,
  });

  const response = await hostingerFetch(
    `/api/vps/v1/virtual-machines/${encodeURIComponent(
      virtualMachineId,
    )}/metrics?${params.toString()}`,
  );

  return response.json() as Promise<HostingerMetricsCollection>;
}

async function hostingerFetch(path: string): Promise<Response> {
  const response = await fetch(new URL(path, HOSTINGER_API_BASE_URL), {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${HOSTINGER_API_TOKEN}`,
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Hostinger API returned ${response.status} for ${path}: ${body}`,
    );
  }

  return response;
}

function latestSample(resource?: HostingerMetricsResource | null) {
  if (!resource?.usage) {
    return null;
  }

  const latest = Object.entries(resource.usage)
    .map(([timestamp, value]) => ({
      timestamp: Number(timestamp),
      value,
    }))
    .filter(
      (sample) =>
        Number.isFinite(sample.timestamp) && Number.isFinite(sample.value),
    )
    .sort((left, right) => right.timestamp - left.timestamp)[0];

  if (!latest) {
    return null;
  }

  return {
    timestampMs: latest.timestamp * 1000,
    value: latest.value,
  };
}

function extractVirtualMachineIds(payload: unknown): string[] {
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { data?: unknown[] })?.data)
      ? (payload as { data: unknown[] }).data
      : [];

  return candidates
    .map((item) => {
      if (!item || typeof item !== "object") {
        return null;
      }

      const id = (item as { id?: unknown; virtual_machine_id?: unknown }).id ??
        (item as { virtual_machine_id?: unknown }).virtual_machine_id;

      return typeof id === "string" || typeof id === "number"
        ? String(id)
        : null;
    })
    .filter((id): id is string => Boolean(id));
}

function getMetricsDateRange() {
  const dateTo = new Date();
  const dateFrom = new Date(
    dateTo.getTime() - METRICS_LOOKBACK_MINUTES * 60 * 1000,
  );

  return {
    dateFrom: dateFrom.toISOString(),
    dateTo: dateTo.toISOString(),
  };
}

function formatLabels(labels: Record<string, string>) {
  const body = Object.entries(labels)
    .map(([key, value]) => `${key}="${escapeLabelValue(value)}"`)
    .join(",");

  return `{${body}}`;
}

function escapeLabelValue(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function ensureToken() {
  if (!HOSTINGER_API_TOKEN) {
    throw new Error("HOSTINGER_API_TOKEN is required.");
  }
}

export default {
  port: PORT,
  fetch: app.fetch,
};
