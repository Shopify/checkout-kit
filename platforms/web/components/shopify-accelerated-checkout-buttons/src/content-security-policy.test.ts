import { afterEach, describe, expect, it, vi } from "vitest";

import {
  contentSecurityPolicyPage,
  documentedConnectSrcHosts,
} from "../test/content-security-policy.test-helpers";
import { fetchWalletBootstrap } from "./wallets-bootstrap-transport";

// The page tells merchants which hosts their Content Security Policy must allow. When a test here
// fails, the element sends to a host the page doesn't name: update the page. The wallet buttons'
// hosts come from the bundle the element loads at runtime, so `pnpm verify` checks them.
describe("documentation/content-security-policy.md", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("lists the host the element's telemetry reports to", async () => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetch);
    // The destination is chosen when the module loads, so this loads a fresh copy.
    vi.resetModules();
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry("accelerated_checkouts");
    client.recordError({ category: "http", stage: "load", code: "5xx", retryable: true });

    await client.flush();
    await client.shutdown({ discardPending: true });

    expect(fetch).toHaveBeenCalledOnce();
    const [url] = fetch.mock.calls[0] as [string];
    expect(documentedConnectSrcHosts()).toContain(new URL(url).host);
  });

  it("tells stores to allow the store domain the element requests its wallet setup from", async () => {
    const fetch = vi.fn(async (..._args: unknown[]) => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetch);

    await expect(
      fetchWalletBootstrap({
        storeDomain: "example.myshopify.com",
        storefrontAccessToken: "storefront-token",
        country: "CA",
        language: "EN",
        cartId: "gid://shopify/Cart/1",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("The wallet bootstrap failed with status 503.");

    const [url] = fetch.mock.calls[0] as [string];
    expect(new URL(url).host).toBe("example.myshopify.com");
    expect(contentSecurityPolicyPage).toMatch(/`store-domain`[^.]*`connect-src`/);
  });
});
