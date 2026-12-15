import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import sdk from "../../../package.json" with { type: "json" };
import { portableWalletsRuntimeDefine } from "../../../scripts/portable-wallets-runtime.ts";
const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
/** Runs the deterministic wallet lab. */
export default defineConfig({
  root: path("."),
  envDir: false,
  envPrefix: [],
  define: {
    CHECKOUT_KIT_PACKAGE_VERSION: JSON.stringify(sdk.version),
    ...portableWalletsRuntimeDefine(),
    // An internal build: telemetry logs unless VITE_CK_TELEMETRY=production. No other
    // environment value reaches client code.
    "import.meta.env.VITE_CK_TELEMETRY": JSON.stringify(
      process.env.VITE_CK_TELEMETRY === "production" ? "production" : "console",
    ),
  },
  build: { outDir: path("../sample-dist"), emptyOutDir: true, target: "es2022", sourcemap: true },
  server: {
    host: "127.0.0.1",
    port: 4178,
    strictPort: true,
    cors: false,
    allowedHosts: ["127.0.0.1", "localhost"],
    fs: { allow: [path("../../../../..")] },
  },
});
