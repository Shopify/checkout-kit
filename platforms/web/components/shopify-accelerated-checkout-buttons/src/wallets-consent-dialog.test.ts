import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  DEFAULT_CLOSE_LABEL,
  FRAME_TIMEOUT_MS,
  STOREFRONT_API_VERSION,
  fetchSubscriptionPolicy,
  openPolicyDialog,
  storefrontLanguageCode,
  type ShopPolicy,
} from "./wallets-consent-dialog";

const request = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "storefront-token",
  country: "ca",
  language: "pt-BR",
  signal: new AbortController().signal,
};
const link = {
  label: "cancellation policy",
  url: "https://checkout.example.com/1/policies/subscription-policy.html",
};

function stubFetch(response: unknown, init: { ok?: boolean } = {}) {
  const fetch = vi.fn(async () => ({ ok: init.ok ?? true, json: async () => response }));
  vi.stubGlobal("fetch", fetch);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return fetch;
}

describe("fetchSubscriptionPolicy", () => {
  it("asks the store's Storefront API for the policy, in the buyer's country and language", async () => {
    const fetch = stubFetch({ data: { shop: { subscriptionPolicy: { body: "<p>Cancel</p>" } } } });

    await expect(fetchSubscriptionPolicy(request)).resolves.toEqual({ body: "<p>Cancel</p>" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://example.myshopify.com/api/${STOREFRONT_API_VERSION}/graphql.json`);
    expect(init.headers).toMatchObject({ "X-Shopify-Storefront-Access-Token": "storefront-token" });
    const body = JSON.parse(String(init.body));
    expect(body.query).toContain("subscriptionPolicy(sanitized: true) { body }");
    expect(body.variables).toEqual({ country: "CA", language: "PT_BR" });
  });

  it.each([
    ["pt-BR", "PT_BR"],
    ["zh-TW", "ZH_TW"],
    ["PT_PT", "PT_PT"],
    ["fr-CA", "FR"],
    ["en-GB", "EN"],
    ["EN", "EN"],
    ["de", "DE"],
  ])("sends %s as the Storefront LanguageCode %s", (language, code) => {
    expect(storefrontLanguageCode(language)).toBe(code);
  });

  it.each([
    ["no policy", { data: { shop: { subscriptionPolicy: null } } }, {}],
    ["an empty body", { data: { shop: { subscriptionPolicy: { body: " " } } } }, {}],
    ["a malformed answer", { data: {} }, {}],
    ["an HTTP failure", {}, { ok: false }],
  ])("gives nothing for %s", async (_case, response, init) => {
    stubFetch(response, init);

    await expect(fetchSubscriptionPolicy(request)).resolves.toBeUndefined();
  });

  it("gives nothing when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("offline"))),
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });

    await expect(fetchSubscriptionPolicy(request)).resolves.toBeUndefined();
  });
});

describe("openPolicyDialog", () => {
  afterEach(() => document.body.replaceChildren());

  function open(load: (signal: AbortSignal) => Promise<ShopPolicy | undefined>) {
    const trigger = document.createElement("a");
    trigger.href = link.url;
    document.body.append(trigger);
    const handle = openPolicyDialog(document.body, {
      link,
      closeLabel: "Fermer",
      trigger,
      load,
    });
    return { dialog: handle.element, trigger, handle };
  }

  it("opens over the page, titled by the link, with a skeleton while the policy loads", async () => {
    let resolve!: (policy: ShopPolicy) => void;
    const { dialog } = open(() => new Promise((next) => (resolve = next)));

    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("h2")?.textContent).toBe("cancellation policy");
    expect(dialog.querySelector("button")?.getAttribute("aria-label")).toBe("Fermer");
    expect(dialog.querySelector("[aria-busy='true'] .skeleton")).not.toBeNull();

    resolve({ body: "<p>Cancel any time.</p>" });
    await vi.waitFor(() => expect(dialog.querySelector("p")?.textContent).toBe("Cancel any time."));
    expect(dialog.querySelector(".skeleton, [aria-busy]")).toBeNull();
    expect(dialog.querySelector("h2")?.textContent).toBe("cancellation policy");
  });

  it("shows the sanitized policy, and opens its links in a new tab", async () => {
    const { dialog } = open(async () => ({
      body: '<h3>Cancellations</h3><p>See the <a href="https://example.com/faq">FAQ</a>.</p>',
    }));

    await vi.waitFor(() => expect(dialog.querySelector("h3")?.textContent).toBe("Cancellations"));
    const anchor = dialog.querySelector<HTMLAnchorElement>(".buyer-consent-dialog__content a")!;
    expect(anchor.target).toBe("_blank");
    expect(anchor.rel).toBe("noopener noreferrer");
  });

  it("offers the policy's page when the policy can't load", async () => {
    const { dialog } = open(async () => undefined);

    await vi.waitFor(() => expect(dialog.querySelector("a")).not.toBeNull());
    const fallback = dialog.querySelector("a")!;
    expect(fallback.href).toBe(link.url);
    expect(fallback.target).toBe("_blank");
  });

  it("closes from its button, removes itself, returns focus and stops loading", async () => {
    let signal!: AbortSignal;
    const { dialog, trigger } = open((given) => {
      signal = given;
      return new Promise(() => {});
    });

    dialog.querySelector("button")!.click();

    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(signal.aborted).toBe(true);
  });

  it("holds the page still while open, and restores it when it closes", () => {
    const style = document.documentElement.style;
    style.overflowX = "clip";
    style.overflowY = "clip";
    const { dialog } = open(() => new Promise(() => {}));
    expect([style.overflowX, style.overflowY]).toEqual(["hidden", "hidden"]);

    dialog.close();
    expect([style.overflowX, style.overflowY]).toEqual(["clip", "clip"]);
    style.overflowX = "";
    style.overflowY = "";
  });

  it("keeps another script's lock on one axis", () => {
    const style = document.documentElement.style;
    style.overflowY = "hidden";
    const { dialog } = open(() => new Promise(() => {}));

    dialog.close();
    expect([style.overflowX, style.overflowY]).toEqual(["", "hidden"]);
    style.overflowY = "";
  });

  it("releases the page when disposed without closing, as a teardown does", () => {
    let signal!: AbortSignal;
    const { dialog, handle } = open((given) => {
      signal = given;
      return new Promise(() => {});
    });

    handle.dispose();
    handle.dispose();
    expect(dialog.isConnected).toBe(false);
    const style = document.documentElement.style;
    expect([style.overflowX, style.overflowY]).toEqual(["", ""]);
    expect(signal.aborted).toBe(true);
  });

  it("closes on a click on its backdrop, but not inside it", () => {
    const { dialog } = open(() => new Promise(() => {}));

    dialog.querySelector("h2")!.click();
    expect(dialog.isConnected).toBe(true);
    dialog.click();
    expect(dialog.isConnected).toBe(false);
  });

  it("has an English close label to fall back on", () => {
    expect(DEFAULT_CLOSE_LABEL).toBe("Close");
  });
});

describe("openPolicyDialog, framed", () => {
  const page = { label: "Privacy Policy", url: "https://merchant-of-record.example.com/privacy" };

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function openFramed() {
    const trigger = document.createElement("a");
    document.body.append(trigger);
    const handle = openPolicyDialog(document.body, {
      link: page,
      closeLabel: "Close",
      trigger,
      framed: true,
    });
    const frame = handle.element.querySelector("iframe")!;
    return { dialog: handle.element, frame, handle };
  }

  it("frames the link's page behind the skeleton, titled by the link", () => {
    const { dialog, frame } = openFramed();

    expect(frame.src).toBe(page.url);
    expect(frame.title).toBe("Privacy Policy");
    expect(frame.hidden).toBe(true);
    expect(dialog.querySelector("h2")?.textContent).toBe("Privacy Policy");
    expect(dialog.querySelector("[aria-busy='true'] .skeleton")).not.toBeNull();
  });

  it("shows the frame once it loads, without moving it", () => {
    const { dialog, frame } = openFramed();
    // Moving a frame in the document reloads it, so it must never be taken out.
    const observer = new MutationObserver(() => {});
    observer.observe(frame.parentNode!, { childList: true });

    frame.dispatchEvent(new Event("load"));

    const removed = observer.takeRecords().flatMap((record) => [...record.removedNodes]);
    observer.disconnect();
    expect(removed).not.toContain(frame);
    expect(removed.length).toBeGreaterThan(0);
    expect(frame.hidden).toBe(false);
    expect(dialog.querySelector(".skeleton, [aria-busy]")).toBeNull();
  });

  it("offers the page's link when the frame doesn't load in time", () => {
    vi.useFakeTimers();
    const { dialog } = openFramed();

    vi.advanceTimersByTime(FRAME_TIMEOUT_MS);

    expect(dialog.querySelector("iframe")).toBeNull();
    const fallback = dialog.querySelector<HTMLAnchorElement>(".buyer-consent-dialog__fallback a")!;
    expect(fallback.href).toBe(page.url);
    expect(fallback.target).toBe("_blank");
  });

  it("keeps a loaded frame past the timeout, and stops waiting when it closes", () => {
    vi.useFakeTimers();
    const loaded = openFramed();
    loaded.frame.dispatchEvent(new Event("load"));
    const closed = openFramed();
    closed.handle.dispose();

    vi.advanceTimersByTime(FRAME_TIMEOUT_MS);

    expect(loaded.dialog.querySelector("iframe")).toBe(loaded.frame);
    expect(loaded.dialog.querySelector(".buyer-consent-dialog__fallback")).toBeNull();
    expect(closed.dialog.querySelector(".buyer-consent-dialog__fallback")).toBeNull();
  });
});
