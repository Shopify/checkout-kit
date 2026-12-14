import {
  createBuildTelemetry,
  type CheckoutKitTelemetry,
  type TelemetryProduct,
} from "@shopify/checkout-kit-telemetry";

// The Web SDK's version: vite.config.ts reads it from the SDK's package.json, as the SDK does.
declare const CHECKOUT_KIT_PACKAGE_VERSION: string;

type TelemetryFactory = (product?: TelemetryProduct) => CheckoutKitTelemetry;

const defaultTelemetryFactory: TelemetryFactory = (product) =>
  createBuildTelemetry(CHECKOUT_KIT_PACKAGE_VERSION, { product });

let telemetryFactory = defaultTelemetryFactory;

/**
 * The SDK's components get their client from core's `createTelemetry`. This component makes the
 * same call itself, with the same version, so its exports differ from theirs only in `product`.
 * Without `product`, the client uses the telemetry package default, `checkout_kit`.
 */
export function createTelemetry(product?: TelemetryProduct): CheckoutKitTelemetry {
  return telemetryFactory(product);
}

export function overrideTelemetryFactoryForTesting(factory: TelemetryFactory | undefined): void {
  telemetryFactory = factory ?? defaultTelemetryFactory;
}
