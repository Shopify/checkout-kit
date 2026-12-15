import type {
  AcceleratedCheckoutAvailability,
  AcceleratedCheckoutRenderEventDetail,
} from "../src/shopify-accelerated-checkout-buttons.types";

export function formatWalletAvailability(availability: AcceleratedCheckoutAvailability): string {
  if (availability.state === "loading") return "loading";
  if (availability.state === "unavailable") return `unavailable (${availability.reason})`;

  const wallets = availability.wallets.join(", ") || "none";
  const failed =
    availability.failed.length > 0 ? `; failed: ${availability.failed.join(", ")}` : "";
  return `ready (${wallets})${failed}`;
}

export function walletAvailabilityEventDetail(
  availability: AcceleratedCheckoutRenderEventDetail["availability"],
): Record<string, string> {
  if (availability.state === "unavailable") {
    return { state: availability.state, reason: availability.reason };
  }

  return {
    state: availability.state,
    wallets: availability.wallets.join(", ") || "none",
    failed: availability.failed.join(", ") || "none",
  };
}
