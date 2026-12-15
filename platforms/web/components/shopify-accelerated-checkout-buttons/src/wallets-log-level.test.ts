import { describe, expectTypeOf, it } from "vitest";

import type { LogLevel as CoreLogLevel } from "@shopify/checkout-kit-core/checkout/types";
import type { LogLevel } from "./shopify-accelerated-checkout-buttons.types";

describe("LogLevel", () => {
  // Declared in this package so the declaration build needs no files from core. Checked by
  // `pnpm typecheck`.
  it("is core's LogLevel", () => {
    expectTypeOf<LogLevel>().toEqualTypeOf<CoreLogLevel>();
  });
});
