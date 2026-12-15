import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createWalletsTelemetry } from "../src/wallets-metrics";
import {
  createWalletLabTelemetryFactory,
  WALLET_LAB_TELEMETRY_EXPORT_EVENT,
  type WalletLabTelemetryExport,
} from "./wallets-lab-telemetry";

const exportsSeen: WalletLabTelemetryExport[] = [];

function collect(event: Event): void {
  exportsSeen.push((event as CustomEvent<WalletLabTelemetryExport>).detail);
}

beforeEach(() => {
  vi.stubEnv("VITE_CK_TELEMETRY", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
  window.addEventListener(WALLET_LAB_TELEMETRY_EXPORT_EVENT, collect);
});

afterEach(() => {
  window.removeEventListener(WALLET_LAB_TELEMETRY_EXPORT_EVENT, collect);
  exportsSeen.length = 0;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("dispatches each local export's request body, as the client built it", async () => {
  const network = vi.spyOn(globalThis, "fetch");
  const telemetry = createWalletLabTelemetryFactory("0.0.0-lab", () => {})("accelerated_checkouts");
  const wallets = createWalletsTelemetry(telemetry);

  wallets.recordWalletsAvailability({
    surface: "headless",
    mode: "cart",
    state: "ready",
    reason: "none",
  });
  await telemetry.flush();
  wallets.recordWalletsError({
    surface: "headless",
    mode: "cart",
    code: "sdk_error",
    phase: "interaction",
  });
  await telemetry.flush({ keepalive: true });

  expect(exportsSeen.map(({ keepalive }) => keepalive)).toEqual([false, true]);
  const [first] = exportsSeen.map(({ body }) => JSON.parse(body));
  expect(first.resourceMetrics[0].resource.attributes).toContainEqual({
    key: "service.version",
    value: { stringValue: "0.0.0-lab" },
  });
  expect(first.resourceMetrics[0].scopeMetrics[0].metrics).toEqual([
    expect.objectContaining({ name: "checkout_kit_wallets_availability" }),
  ]);
  expect(network).not.toHaveBeenCalled();
});
