// @vitest-environment node
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

// The lab is an internal build, so the shared rule keeps its telemetry local unless
// VITE_CK_TELEMETRY=production.
it.each([
  [undefined, "console"],
  ["console", "console"],
  ["production", "production"],
] as const)("builds the lab with telemetry mode %s as %s", async (mode, expected) => {
  vi.stubEnv("VITE_CK_TELEMETRY", mode);

  const resolved = await resolveConfig(
    { configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)), logLevel: "silent" },
    "build",
  );

  expect(resolved.define?.["import.meta.env.VITE_CK_TELEMETRY"]).toBe(JSON.stringify(expected));
});

// The package build is a release build: its config sets no destination, so it reports.
// `--mode internal` builds the internal test package, which logs even with
// VITE_CK_TELEMETRY=production.
it.each([
  ["package", undefined, undefined],
  ["package", "production", undefined],
  ["internal", undefined, "console"],
  ["internal", "console", "console"],
  ["internal", "production", "console"],
] as const)(
  "builds the package in mode %s with telemetry mode %s as %s",
  async (mode, telemetry, expected) => {
    vi.stubEnv("VITE_CK_TELEMETRY", telemetry);

    const resolved = await resolveConfig(
      {
        configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
        mode,
        logLevel: "silent",
      },
      "build",
    );

    expect(resolved.define?.["import.meta.env.VITE_CK_TELEMETRY"]).toBe(
      expected && JSON.stringify(expected),
    );
  },
);
