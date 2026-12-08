import { expect, test } from "../../support";

const invalidSrcWarning =
  "<shopify-checkout>: src property is empty or invalid, cannot open checkout";
// The decoder's reason follows the message as a second console argument.
const decodeError = /^<shopify-checkout>: dropped ec\.start: failed to decode payload\b/;

// The kit writes no debug messages, so these checks use its warnings and errors.
// Each test waits for a public event that follows the message, so a message that
// was going to be written has been written by the time the logs are read.
test.describe("log level", () => {
  for (const logLevel of ["error", "none", undefined] as const) {
    test(`does not write warnings at log level ${logLevel ?? "default (error)"}`, async ({
      host,
    }) => {
      await host.goto();
      await host.configure({ src: "not-a-url", logLevel });

      await host.clickBuy();

      await host.expectEvent("error");
      expect(host.logs).toEqual([]);
    });
  }

  test("writes the same warning at log level warn", async ({ host }) => {
    await host.goto();
    await host.configure({ src: "not-a-url", logLevel: "warn" });

    await host.clickBuy();

    await host.expectEvent("error");
    await expect.poll(() => host.kitLogs("warning")).toEqual([invalidSrcWarning]);
  });

  test("does not write errors at log level none", async ({ host }) => {
    const popup = await host.startCheckout({ logLevel: "none" });
    await popup.waitForReadyResponse();

    await popup.malformedStart();
    await popup.start();

    await expect.poll(() => host.eventTypes()).toEqual(["start"]);
    expect(host.logs).toEqual([]);
  });

  test("writes the same error at log level error", async ({ host }) => {
    const popup = await host.startCheckout({ logLevel: "error" });
    await popup.waitForReadyResponse();

    await popup.malformedStart();
    await popup.start();

    await expect.poll(() => host.eventTypes()).toEqual(["start"]);
    await expect.poll(() => host.kitLogs("error")).toEqual([expect.stringMatching(decodeError)]);
  });
});
