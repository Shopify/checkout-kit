import { checkoutSrc, expect, test } from "../../support";

test.use({ checkoutStub: "blank" });

// The overlay is the kit's only chrome on Web. It is a fixed dark scrim that
// does not follow the appearance, so every appearance must leave it unchanged.
const overlayScrimColor = "rgba(0, 0, 0, 0.8)";

test.describe("appearance (colour scheme)", () => {
  for (const { appearance, colorScheme, branding } of [
    { appearance: "app:light", colorScheme: "light", branding: "app" },
    { appearance: "app:dark", colorScheme: "dark", branding: "app" },
    { appearance: "app:automatic", colorScheme: "automatic", branding: "app" },
    { appearance: "storefront", colorScheme: "web_default", branding: "shop" },
  ]) {
    test(`${appearance} reaches the popup URL and leaves the overlay unchanged`, async ({
      host,
    }) => {
      const popup = await host.startCheckout({ appearance });

      await expect(host.component).toHaveAttribute("appearance", appearance);
      const url = new URL(popup.page.url());
      expect(url.searchParams.get("ec_color_scheme")).toBe(colorScheme);
      expect(url.searchParams.get("ck_branding")).toBe(branding);
      await expect(host.overlay).toBeVisible();
      expect(await host.overlayScrimColor()).toBe(overlayScrimColor);
    });
  }

  test("defaults to storefront when no appearance is set", async ({ host }) => {
    const popup = await host.startCheckout();

    await expect(host.component).not.toHaveAttribute("appearance");
    const url = new URL(popup.page.url());
    expect(url.searchParams.get("ec_color_scheme")).toBe("web_default");
    expect(url.searchParams.get("ck_branding")).toBe("shop");
  });

  test("replaces a colour scheme already present in src", async ({ host, page }) => {
    await host.goto();
    const src = checkoutSrc({
      host_origin: new URL(page.url()).origin,
      ec_color_scheme: "light",
      ck_branding: "shop",
    });

    const popup = await host.startCheckout({ src, appearance: "app:dark" });

    const url = new URL(popup.page.url());
    expect(url.searchParams.getAll("ec_color_scheme")).toEqual(["dark"]);
    expect(url.searchParams.getAll("ck_branding")).toEqual(["app"]);
  });

  test("warns about an unsupported appearance and opens checkout without a colour scheme", async ({
    host,
  }) => {
    const popup = await host.startCheckout({ appearance: "midnight", logLevel: "warn" });

    const url = new URL(popup.page.url());
    expect(url.searchParams.has("ec_color_scheme")).toBe(false);
    expect(url.searchParams.has("ck_branding")).toBe(false);
    await expect
      .poll(() => host.kitLogs("warning"))
      .toEqual(['<shopify-checkout>: appearance="midnight" is not supported and will be ignored']);
    await expect(host.overlay).toBeVisible();
    expect(await host.overlayScrimColor()).toBe(overlayScrimColor);
  });
});
