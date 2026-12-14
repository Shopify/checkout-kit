import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";

import { experimentDefines } from "../scripts/experiments";
import { createSampleConfig } from "./vite.config";

// This configuration never writes to a release directory or uses the published CDN.
export default defineConfig((environment) => {
  if (environment.mode === "cdn") throw new Error("Experiments require the source SDK.");
  const config = createSampleConfig(environment, experimentDefines(["INLINE"]));
  return mergeConfig(config, {
    build: {
      outDir: fileURLToPath(new URL("./dist-experimental/", import.meta.url)),
    },
  });
});
