import { defineConfig } from "vitest/config";
import { experimentDefines } from "./scripts/experiments";
import packageJson from "./package.json" with { type: "json" };

export default defineConfig({
  define: {
    ...experimentDefines(["INLINE"]),
    CHECKOUT_KIT_PACKAGE_VERSION: JSON.stringify(packageJson.version),
  },
  test: {
    name: "experiments",
    environment: "happy-dom",
    environmentOptions: {
      happyDOM: { settings: { disableIframePageLoading: true, disableErrorCapturing: true } },
    },
    setupFiles: ["./vitest.setup.ts"],
    include: ["components/shopify-checkout/src/experiments/*.test.ts"],
  },
});
