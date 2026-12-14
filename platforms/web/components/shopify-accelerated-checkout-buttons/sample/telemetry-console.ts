interface OtlpDataPoint {
  attributes?: Array<{
    key: string;
    value: { stringValue?: string; boolValue?: boolean };
  }>;
  asInt?: string;
  count?: string;
  sum?: number;
}

interface OtlpMetric {
  name: string;
  unit?: string;
  sum?: { dataPoints: OtlpDataPoint[] };
  histogram?: { dataPoints: OtlpDataPoint[] };
}

interface OtlpPayload {
  resourceMetrics?: Array<{ scopeMetrics?: Array<{ metrics?: OtlpMetric[] }> }>;
}

const LOG_PREFIX = "[Checkout Kit telemetry]";

/** Prints one telemetry export to the console, one line per data point. */
export function logTelemetryExport(body: string): void {
  for (const line of describeTelemetryExport(body)) {
    // oxlint-disable-next-line no-console -- The sample prints telemetry exports for inspection.
    console.info(`${LOG_PREFIX} ${line}`);
  }
}

/** One line per data point: the metric, its value, and its labels. */
export function describeTelemetryExport(body: string): string[] {
  const payload = JSON.parse(body) as OtlpPayload;
  const metrics = (payload.resourceMetrics ?? []).flatMap((resource) =>
    (resource.scopeMetrics ?? []).flatMap((scope) => scope.metrics ?? []),
  );
  return metrics.flatMap((metric) => {
    const points = metric.histogram?.dataPoints ?? metric.sum?.dataPoints ?? [];
    return points.map((point) =>
      [metric.name, metricValue(metric, point), ...labels(point)].join(" · "),
    );
  });
}

function metricValue(metric: OtlpMetric, point: OtlpDataPoint): string {
  if (!metric.histogram) return `×${point.asInt ?? 0}`;
  const count = Number(point.count ?? 0);
  const sum = Math.round(point.sum ?? 0);
  const unit = metric.unit ? ` ${metric.unit}` : "";
  return count === 1 ? `${sum}${unit}` : `${count} values, ${sum}${unit} total`;
}

function labels(point: OtlpDataPoint): string[] {
  return (point.attributes ?? []).map(
    ({ key, value }) => `${key}=${String(value.stringValue ?? value.boolValue)}`,
  );
}
