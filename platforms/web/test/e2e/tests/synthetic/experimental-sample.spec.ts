import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import type { ShopifyCheckout } from "@shopify/checkout-kit";
import { createServer, type ViteDevServer } from "vite";

let sample: ViteDevServer;

test.beforeAll(async () => {
  sample = await createServer({
    configFile: fileURLToPath(
      new URL("../../../../sample/vite.experiments.config.ts", import.meta.url),
    ),
    server: { host: "127.0.0.1", port: 0, open: false, hmr: false },
  });
  await sample.listen();
});

test.afterAll(async () => {
  await sample?.close();
});

async function openInlineCheckout(page: Page) {
  await page.goto(sample.resolvedUrls?.local[0] ?? "");
  await page.evaluate(async () => {
    await customElements.whenDefined("shopify-checkout");
    const checkout = document.body.appendChild(
      document.createElement("shopify-checkout"),
    ) as ShopifyCheckout;
    checkout.id = "inline-loading";
    checkout.setAttribute("target", "inline");
    checkout.src = "https://store.example/checkouts/sample";
    checkout.open();
    checkout.scrollIntoView();
  });
  return page.locator("#inline-loading");
}

test("hiding an open checkout hides its iframe until the host is shown again", async ({ page }) => {
  await page.route("https://store.example/checkouts/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<button>Continue checkout</button>" }),
  );
  await page.goto(sample.resolvedUrls?.local[0] ?? "");
  await page.evaluate(async () => {
    await customElements.whenDefined("shopify-checkout");
    const merchant = document.body.appendChild(document.createElement("section"));
    merchant.id = "merchant";
    const root = merchant.attachShadow({ mode: "open" });
    const checkout = root.appendChild(
      document.createElement("shopify-checkout"),
    ) as ShopifyCheckout;
    checkout.setAttribute("target", "inline");
    checkout.src = "https://store.example/checkouts/sample";
    checkout.open();
  });

  const checkout = page.locator("#merchant shopify-checkout");
  const button = checkout.frameLocator("iframe").getByRole("button", { name: "Continue checkout" });
  await expect(button).toBeVisible();
  await checkout.evaluate((element) => element.toggleAttribute("hidden", true));
  await expect(checkout).toBeHidden();
  await checkout.evaluate((element) => element.toggleAttribute("hidden", false));
  await expect(button).toBeVisible();
});

test("inline checkout respects host sizing within the available width", async ({ page }) => {
  await page.route("https://store.example/checkouts/**", () => {});
  const checkout = await openInlineCheckout(page);
  const frame = checkout.locator("iframe");
  await page.addStyleTag({ content: "body { display: block; }" });
  await expect(frame).toHaveCSS("width", "400px");
  await expect(frame).toHaveCSS("height", "600px");

  const merchant = await page.addStyleTag({
    content: "#inline-loading { width: 450px; max-height: 480px; }",
  });
  await expect(frame).toHaveCSS("width", "450px");
  await expect(frame).toHaveCSS("height", "480px");
  await merchant.evaluate((style) => {
    style.textContent = "#inline-loading { width: 100%; }";
  });
  await expect(frame).toHaveCSS("width", "480px");
  await merchant.evaluate((style) => style.parentNode?.removeChild(style));

  const row = await page.addStyleTag({
    content: `
      body { display: flex; flex-direction: row; width: 600px; }
      body > :not(#inline-loading) { display: none; }
      body::before { content: ""; flex: none; width: 300px; }
    `,
  });
  await expect(frame).toHaveCSS("width", "300px");
  await row.evaluate((style) => style.parentNode?.removeChild(style));

  for (const width of [320, 360, 480]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(frame).toHaveCSS("width", `${width}px`);
  }
});

test("the inline placeholder stays under checkout's frame and under earlier page UI", async ({
  page,
}) => {
  // Checkout's document never answers, so the placeholder stays.
  await page.route("https://store.example/checkouts/**", () => {});
  const checkout = await openInlineCheckout(page);
  const placeholder = checkout.locator("[data-experimental-inline-loading]");
  await expect(placeholder).toBeVisible();
  const host = await checkout.boundingBox();
  expect(await checkout.locator("iframe").boundingBox()).toEqual(host);
  expect(await placeholder.boundingBox()).toEqual(host);
  const hits = await checkout.evaluate((element) => {
    const root = element.shadowRoot;
    const frame = root?.querySelector("iframe");
    const spinner = root?.querySelector("[data-experimental-inline-loading] svg");
    if (!root || !frame || !spinner) return undefined;
    const box = spinner.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    // The frame paints over the spinner, so checkout's skeleton covers it.
    const frameOnTop = root.elementFromPoint(x, y) === frame;
    // Page UI that comes earlier and is positioned with z-index: auto, like a menu over checkout.
    const menu = document.createElement("div");
    menu.style.cssText = `position: absolute; left: ${x + scrollX - 50}px; top: ${
      y + scrollY - 50
    }px; inline-size: 100px; block-size: 100px;`;
    document.body.prepend(menu);
    return { frameOnTop, menuOnTop: document.elementFromPoint(x, y) === menu };
  });
  expect(hits).toEqual({ frameOnTop: true, menuOnTop: true });
});

test("the inline placeholder follows the appearance and keeps turning under reduced motion", async ({
  page,
}) => {
  await page.route("https://store.example/checkouts/**", () => {});
  const checkout = await openInlineCheckout(page);
  const placeholder = checkout.locator("[data-experimental-inline-loading]");
  const light = ["rgb(255, 255, 255)", "rgb(0, 91, 209)"];
  const dark = ["rgb(29, 29, 31)", "rgb(11, 150, 241)"];
  for (const [appearance, colorScheme, colors] of [
    [null, "dark", light],
    ["app:light", "dark", light],
    ["app:dark", "light", dark],
    ["app:automatic", "light", light],
    ["app:automatic", "dark", dark],
    ["storefront", "dark", light],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    await checkout.evaluate((element, value) => {
      if (value === null) element.removeAttribute("appearance");
      else element.setAttribute("appearance", value);
    }, appearance);
    const actual = await placeholder.evaluate((element) => {
      const { backgroundColor, color } = getComputedStyle(element);
      return [backgroundColor, color];
    });
    expect(actual, `${appearance ?? "no appearance"} in the ${colorScheme} scheme`).toEqual(colors);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  const playStates = await checkout.evaluate((element) =>
    (element.shadowRoot?.getAnimations() ?? []).map((animation) => animation.playState),
  );
  expect(playStates).toEqual(["running", "running"]);
});

test("checkout's handshake ends the inline placeholder while an image still loads", async ({
  page,
}) => {
  // The image never answers, so the frame's load event does not fire.
  await page.route("https://store.example/slow.png", () => {});
  await page.route("https://store.example/checkouts/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<h1>Checkout</h1><img src="https://store.example/slow.png" alt="">
        <script>
          parent.postMessage(
            { jsonrpc: "2.0", method: "ec.ready", id: "ready", params: { delegate: [] } },
            "*",
          );
        </script>`,
    }),
  );
  const checkout = await openInlineCheckout(page);
  await expect(
    checkout.frameLocator("iframe").getByRole("heading", { name: "Checkout" }),
  ).toBeVisible();
  await expect(checkout.locator("[data-experimental-inline-loading]")).toHaveCount(0);
});

test("the ordinary sample falls back to popup when inline was saved", async ({ page }) => {
  const ordinary = await createServer({
    configFile: fileURLToPath(new URL("../../../../sample/vite.config.ts", import.meta.url)),
    server: { host: "127.0.0.1", port: 0, open: false, hmr: false },
  });
  try {
    await ordinary.listen();
    await page.addInitScript(() => localStorage.setItem("checkout-kit:web-demo:target", "inline"));
    await page.goto(ordinary.resolvedUrls?.local[0] ?? "");
    await expect(page.locator("shopify-checkout")).toBeAttached();
    await expect(page.locator("#checkout-target")).toHaveValue("popup");
    await page.evaluate(() => {
      Object.assign(window, { __CHECKOUT_EXPERIMENT_INLINE__: true });
      window.open = () => null;
      const checkout = document.querySelector("shopify-checkout") as ShopifyCheckout;
      checkout.setAttribute("target", "inline");
      checkout.src = "https://store.example/checkouts/sample";
      checkout.open();
    });
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("shopify-checkout iframe")).toHaveCount(0);
  } finally {
    await ordinary.close();
  }
});

test("a shopper can build a cart and open the inline checkout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.route("https://store.example/products.json*", (route) =>
    route.fulfill({
      json: {
        products: Array.from({ length: 30 }, (_, index) => ({
          title: `Product ${index + 1}`,
          variants: [{ id: index + 1, title: "Default Title", price: "1.00", available: true }],
        })),
      },
    }),
  );
  await page.route("https://store.example/cart/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Sample checkout</h1>" }),
  );
  await page.goto(sample.resolvedUrls?.local[0] ?? "");
  await expect(page.locator('#checkout-target option[value="inline"]')).toBeAttached();
  await page.locator("#checkout-target").selectOption("inline");
  await expect(page.locator("[data-experimental-inline-host]")).toBeAttached();
  await page.locator("#storefront-domain").fill("store.example");
  await expect(page.locator(".product-card")).toHaveCount(30);
  const products = page.getByLabel("Product variants");
  await expect.poll(() => products.evaluate((list) => list.clientHeight)).toBeGreaterThan(0);
  await products.getByRole("button", { name: "Add to cart" }).last().click();
  expect(await products.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator("#cart-checkout")).toBeEnabled();
  await page.locator("#cart-checkout").click();
  const iframe = page.locator("shopify-checkout iframe");
  await expect(iframe).toBeInViewport();
  await expect(iframe).toBeFocused();
  await expect(
    page.frameLocator("iframe").getByRole("heading", { name: "Sample checkout" }),
  ).toBeVisible();
});

test("the experimental sample restores a saved inline target", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("checkout-kit:web-demo:target", "inline"));
  await page.goto(sample.resolvedUrls?.local[0] ?? "");
  await expect(page.locator("#checkout-target")).toHaveValue("inline");
  await expect(page.locator("shopify-checkout")).toHaveAttribute("target", "inline");
  await page.route("https://store.example/checkouts/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Checkout</h1>" }),
  );
  await page.evaluate(() => {
    Object.assign(window, { __CHECKOUT_EXPERIMENT_INLINE__: false });
    const checkout = document.querySelector("shopify-checkout") as ShopifyCheckout;
    checkout.src = "https://store.example/checkouts/sample";
    checkout.open();
  });
  await expect(
    page.frameLocator("iframe").getByRole("heading", { name: "Checkout" }),
  ).toBeVisible();
});

for (const target of ["popup"]) {
  test(`the experimental sample can retry a blocked ${target} launch`, async ({ page }) => {
    await page.addInitScript(() => {
      window.open = () => null;
    });
    await page.goto(sample.resolvedUrls?.local[0] ?? "");
    await expect(page.locator('#checkout-target option[value="inline"]')).toBeAttached();
    await page.locator('[name="source-mode"][value="manual"]').check();
    await page.locator("#checkout-target").selectOption(target);
    await page.locator("#manual-src").fill("https://example.com/checkouts/sample");
    await page.locator("#manual-checkout").click();

    const blockedEvents = page.locator(".event-entry-name").filter({ hasText: /^blocked$/ });
    await expect(blockedEvents).toHaveCount(1);
    await page.getByRole("dialog").getByRole("button", { name: "Open checkout" }).click();
    await expect(blockedEvents).toHaveCount(2);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("#checkout-target")).toBeEnabled();
  });
}
