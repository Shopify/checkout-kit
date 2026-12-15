import { fileURLToPath } from "node:url";
import { dts } from "rolldown-plugin-dts";
import { defineConfig } from "vitest/config";
import sdk from "../../package.json" with { type: "json" };
import { portableWalletsRuntimeDefine } from "../../scripts/portable-wallets-runtime.ts";
const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
// `--mode package` is the prepack build that size budgets measure. `--mode internal` is the
// same build for internal testing. It is an internal build, so telemetry logs to the console,
// even with VITE_CK_TELEMETRY=production: test stores don't report to production metrics.
// No build includes Portable Wallets: the component loads it from PW's CDN at runtime.
export default defineConfig(({ mode }) => ({
  server: { fs: { allow: [path("../../../..")] } },
  define: {
    CHECKOUT_KIT_PACKAGE_VERSION: JSON.stringify(sdk.version),
    ...(mode === "internal"
      ? { "import.meta.env.VITE_CK_TELEMETRY": JSON.stringify("console") }
      : {}),
    ...portableWalletsRuntimeDefine(),
  },
  // Generated declarations must not go through the JS transform.
  oxc: { exclude: [/\.js$/, /\.d\.[cm]?ts$/] },
  // Bundles declarations the same way as the Web SDK, for the approved `api/` contract.
  // Public types come only from this package: a type from core would need its files as roots
  // and an eager declaration build, which takes the build from about 300 MB to over 2 GB.
  // TypeScript's declaration emit keeps the doc comment on each union member, such as each error
  // code; the SDK tsconfig's isolatedDeclarations would switch to oxc's emit, which drops them.
  plugins: dts({ compilerOptions: { isolatedDeclarations: false } }).map((plugin) => ({
    ...plugin,
    apply: "build" as const,
  })),
  build: {
    target: "es2022",
    sourcemap: true,
    lib: {
      entry: { index: path("src/index.ts"), register: path("src/register.ts") },
      formats: ["es"],
      fileName: (_, name) => `${name}.js`,
    },
    rollupOptions: {
      // Stable names and minification, as in the SDK, so budgets measure the
      // code it would ship and per-file budgets survive rebuilds.
      output: {
        chunkFileNames: "chunks/[name].js",
        minify: { compress: true, mangle: true, codegen: true },
      },
    },
  },
  test: {
    environment: "happy-dom",
    setupFiles: ["./test/setup.ts"],
    include: ["src/**/*.test.ts", "sample/**/*.test.ts"],
  },
}));
