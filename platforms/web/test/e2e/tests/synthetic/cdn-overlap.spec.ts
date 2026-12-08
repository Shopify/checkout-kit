import { expect, test } from "../../support";

test("overlapping calls share failed attempts and retry only the missing component", async ({
  page,
}) => {
  const shopPayRequests: string[] = [];
  const checkoutRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/cdn/assets/shopify-checkout/")) {
      checkoutRequests.push(request.url());
    }
  });
  await page.route("**/cdn/assets/shop-pay/*.js*", async (route) => {
    shopPayRequests.push(route.request().url());
    // Exhaust the first call, then force the next call to retry once as well.
    if (shopPayRequests.length <= 4) {
      await route.fulfill({ status: 503, body: "Temporary outage" });
    } else {
      await route.continue();
    }
  });
  await page.goto("/cdn");

  const outcomes = await page.evaluate(async () => {
    const loaderUrl = "/cdn/checkout-kit.js";
    const { loadComponents } = await import(loaderUrl);
    const calls = await Promise.allSettled([
      loadComponents(["shopify-checkout", "shop-pay"]),
      loadComponents(["shop-pay"]),
      loadComponents(["shopify-checkout"]),
    ]);
    return calls.map((call) => call.status);
  });
  expect(outcomes).toEqual(["rejected", "rejected", "fulfilled"]);
  expect(shopPayRequests).toHaveLength(3);
  expect(checkoutRequests).toHaveLength(1);

  const registered = await page.evaluate(async () => {
    const loaderUrl = "/cdn/checkout-kit.js";
    const { loadComponents } = await import(loaderUrl);
    await loadComponents(["shopify-checkout", "shop-pay"]);
    return ["shopify-checkout", "shop-pay"].map((name) => Boolean(customElements.get(name)));
  });
  expect(registered).toEqual([true, true]);
  expect(shopPayRequests).toHaveLength(5);
  expect(new Set(shopPayRequests).size).toBe(5);
  expect(checkoutRequests).toHaveLength(1);
});
