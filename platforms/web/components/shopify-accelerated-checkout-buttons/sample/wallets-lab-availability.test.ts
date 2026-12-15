import { describe, expect, it } from "vitest";

import {
  formatWalletAvailability,
  walletAvailabilityEventDetail,
} from "./wallets-lab-availability";

describe("wallet lab availability presentation", () => {
  it("shows failed wallets in the inspector", () => {
    expect(
      formatWalletAvailability({
        state: "ready",
        wallets: ["shop_pay", "apple_pay"],
        failed: ["paypal"],
      }),
    ).toBe("ready (shop_pay, apple_pay); failed: paypal");
  });

  it("shows unavailable reasons in the inspector", () => {
    expect(formatWalletAvailability({ state: "unavailable", reason: "no_wallet" })).toBe(
      "unavailable (no_wallet)",
    );
  });

  it("retains the complete public render detail in the timeline", () => {
    expect(
      walletAvailabilityEventDetail({
        state: "ready",
        wallets: ["shop_pay", "apple_pay"],
        failed: ["paypal"],
      }),
    ).toEqual({
      state: "ready",
      wallets: "shop_pay, apple_pay",
      failed: "paypal",
    });
    expect(walletAvailabilityEventDetail({ state: "unavailable", reason: "setup_error" })).toEqual({
      state: "unavailable",
      reason: "setup_error",
    });
  });
});
