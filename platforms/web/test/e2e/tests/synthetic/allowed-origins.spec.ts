import { expect, partnerOrigin, test } from "../../support";

const dropWarning = `<shopify-checkout>: Dropped message from origin "${partnerOrigin}" not in allowlist`;

// Checkout starts on the cart URL's origin, which the kit always trusts, then
// moves to another origin in the same window. Only `allowed-origins` decides
// whether the kit accepts messages from there.
test.describe("allowed origins", () => {
  for (const { name, allowedOrigins } of [
    { name: "no allowed origins", allowedOrigins: undefined },
    { name: "allowed origins that do not match", allowedOrigins: ["https://other.example.test"] },
  ]) {
    test(`drops messages from an origin outside the allowlist with ${name}`, async ({ host }) => {
      const popup = await host.startCheckout({ allowedOrigins, logLevel: "warn" });
      await popup.waitForReadyResponse();

      await popup.moveToOrigin(partnerOrigin);
      await popup.start();
      await popup.complete();

      // The synthetic checkout sends ec.ready on load, then start and complete.
      await expect
        .poll(() => host.kitLogs("warning"))
        .toEqual([dropWarning, dropWarning, dropWarning]);
      expect(await host.receivedEvents()).toEqual([]);
      expect(await host.checkout()).toBeUndefined();
      expect(popup.isClosed()).toBe(false);
    });
  }

  for (const { name, allowedOrigins } of [
    { name: "an exact origin", allowedOrigins: [partnerOrigin] },
    { name: "a wildcard subdomain", allowedOrigins: ["https://*.example.test"] },
  ]) {
    test(`accepts messages from an origin the allowlist names as ${name}`, async ({ host }) => {
      const popup = await host.startCheckout({ allowedOrigins, logLevel: "warn" });
      await popup.waitForReadyResponse();

      await popup.moveToOrigin(partnerOrigin);
      await popup.waitForReadyResponse();
      await popup.start();

      await expect.poll(() => host.eventTypes()).toEqual(["start"]);
      expect(host.kitLogs("warning")).toEqual([]);
    });
  }
});
