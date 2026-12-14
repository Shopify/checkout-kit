import { describe, expect, it, vi } from "vitest";

import { parseBuyerConsent, renderConsentNotice } from "./wallets-buyer-consent";

const subscription = {
  text: "By continuing, I agree to the {cancellationPolicyLink} and authorize you to charge me.",
  cancellationPolicyLabel: "cancellation policy",
  cancellationPolicyUrl:
    "https://checkout.example.com/1/policies/subscription-policy.html?locale=en",
};

const managedMarkets = {
  text:
    "By placing your order, you agree to the {termsAndConditionsLink} and " +
    "{privacyPolicyLink}, and to share your information with Example Store.",
  termsAndConditionsLabel: "Terms and Conditions",
  termsAndConditionsUrl: "https://merchant-of-record.example.com/terms",
  privacyPolicyLabel: "Privacy Policy",
  privacyPolicyUrl: "https://merchant-of-record.example.com/privacy",
};

describe("parseBuyerConsent", () => {
  it("reads the subscription notice with its link", () => {
    expect(parseBuyerConsent({ subscription })).toEqual({
      subscription: {
        text: subscription.text,
        links: {
          cancellationPolicyLink: {
            label: "cancellation policy",
            url: subscription.cancellationPolicyUrl,
          },
        },
      },
    });
  });

  it("reads its own parsed notice again, unchanged, as a second parse does", () => {
    const parsed = parseBuyerConsent({ subscription });

    expect(parseBuyerConsent(parsed)).toEqual(parsed);
  });

  it.each([
    ["an unknown placeholder name", { "{other}": "x" }],
    [
      "a non-https link",
      { cancellationPolicyLink: { label: "policy", url: "http://example.com/" } },
    ],
    ["an empty label", { cancellationPolicyLink: { label: "", url: "https://example.com/" } }],
  ])("still rejects a parsed notice with %s", (_case, links) => {
    expect(parseBuyerConsent({ subscription: { text: subscription.text, links } })).toEqual({});
  });

  it("reads the dialog's close label, and ignores one that isn't text", () => {
    expect(parseBuyerConsent({ subscription, closeLabel: "Fermer" }).closeLabel).toBe("Fermer");
    expect(parseBuyerConsent({ subscription, closeLabel: "" })).not.toHaveProperty("closeLabel");
    expect(parseBuyerConsent({ closeLabel: 3 })).toEqual({});
    // A second parse keeps it.
    expect(parseBuyerConsent(parseBuyerConsent({ closeLabel: "Fermer" }))).toEqual({
      closeLabel: "Fermer",
    });
  });

  it("ignores notices it doesn't know", () => {
    expect(parseBuyerConsent({ subscription, somethingNew: { text: "x" } })).toEqual(
      parseBuyerConsent({ subscription }),
    );
  });

  it.each([
    ["no buyerConsent", undefined],
    ["a non-object", "consent"],
    ["no subscription", {}],
    ["empty text", { subscription: { ...subscription, text: "" } }],
    ["no label", { subscription: { ...subscription, cancellationPolicyLabel: "" } }],
    ["a relative URL", { subscription: { ...subscription, cancellationPolicyUrl: "/policies" } }],
    [
      "a non-https URL",
      { subscription: { ...subscription, cancellationPolicyUrl: "javascript:alert(1)" } },
    ],
    ["text without the marker", { subscription: { ...subscription, text: "I agree." } }],
  ])("leaves the notice out for %s, without throwing", (_case, value) => {
    expect(parseBuyerConsent(value)).toEqual({});
  });

  it("keeps a notice whose text repeats a marker", () => {
    const text = "{cancellationPolicyLink} and {cancellationPolicyLink}";

    expect(parseBuyerConsent({ subscription: { ...subscription, text } }).subscription?.text).toBe(
      text,
    );
  });

  it("reads the Managed Markets notice with its two links", () => {
    expect(parseBuyerConsent({ subscription, managedMarkets }).managedMarkets).toEqual({
      text: managedMarkets.text,
      links: {
        termsAndConditionsLink: {
          label: "Terms and Conditions",
          url: managedMarkets.termsAndConditionsUrl,
        },
        privacyPolicyLink: { label: "Privacy Policy", url: managedMarkets.privacyPolicyUrl },
      },
    });
  });

  it("reads a parsed Managed Markets notice again, unchanged, as a second parse does", () => {
    const parsed = parseBuyerConsent({ managedMarkets });

    expect(parseBuyerConsent(parsed)).toEqual(parsed);
  });

  it("leaves the Managed Markets notice out when the bootstrap doesn't return one", () => {
    expect(parseBuyerConsent({ subscription })).not.toHaveProperty("managedMarkets");
  });

  it.each([
    ["null", null],
    ["a missing link", { ...managedMarkets, privacyPolicyUrl: undefined }],
    ["a non-https link", { ...managedMarkets, termsAndConditionsUrl: "http://example.com/" }],
    ["text without a marker", { ...managedMarkets, text: "By placing your order, you agree." }],
  ])("reads a Managed Markets notice with %s as unreadable (null)", (_case, value) => {
    const parsed = parseBuyerConsent({ subscription, managedMarkets: value });

    expect(parsed.managedMarkets).toBeNull();
    // A second parse keeps it unreadable rather than dropping it.
    expect(parseBuyerConsent(parsed).managedMarkets).toBeNull();
  });
});

describe("renderConsentNotice", () => {
  it("builds text and a link that opens in a new tab", () => {
    const container = document.createElement("small");
    renderConsentNotice(parseBuyerConsent({ subscription }).subscription!, container);

    expect(container.textContent).toBe(
      "By continuing, I agree to the cancellation policy and authorize you to charge me.",
    );
    const link = container.querySelector("a")!;
    expect(link.getAttribute("part")).toBe("buyer-consent-link");
    expect(link.href).toBe(subscription.cancellationPolicyUrl);
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(link.textContent).toBe("cancellation policy");
  });

  it("hands a plain click on a link to the caller, and leaves modified clicks to the browser", () => {
    const container = document.createElement("small");
    const onLinkClick = vi.fn();
    renderConsentNotice(parseBuyerConsent({ subscription }).subscription!, container, onLinkClick);
    const anchor = container.querySelector("a")!;

    const plain = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(onLinkClick).toHaveBeenCalledExactlyOnceWith(
      { label: "cancellation policy", url: subscription.cancellationPolicyUrl },
      anchor,
    );

    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      const modified = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      anchor.dispatchEvent(modified);
      expect(modified.defaultPrevented).toBe(false);
    }
    expect(onLinkClick).toHaveBeenCalledOnce();
  });

  it("never parses the text as HTML", () => {
    const container = document.createElement("small");
    renderConsentNotice(
      {
        text: '<img src=x onerror="alert(1)"> {link} <b>bold</b>',
        links: { link: { label: "<i>label</i>", url: "https://example.com/" } },
      },
      container,
    );

    expect(container.querySelector("img, b, i")).toBeNull();
    expect(container.textContent).toBe('<img src=x onerror="alert(1)"> <i>label</i> <b>bold</b>');
  });

  it("keeps a marker without a link as text, and replaces earlier content", () => {
    const container = document.createElement("small");
    container.textContent = "stale";
    renderConsentNotice({ text: "See {unknown}.", links: {} }, container);

    expect(container.textContent).toBe("See {unknown}.");
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("renderConsentNotice with repeated markers", () => {
  it("links the first marker of each link and leaves a repeat, such as one in a shop name, as text", () => {
    const container = document.createElement("small");
    const notice = parseBuyerConsent({
      managedMarkets: {
        ...managedMarkets,
        text:
          "You agree to the {termsAndConditionsLink} and {privacyPolicyLink}, and to share " +
          "your information with Shop {privacyPolicyLink}.",
      },
    }).managedMarkets!;

    renderConsentNotice(notice, container);

    expect([...container.querySelectorAll("a")].map((anchor) => anchor.textContent)).toEqual([
      "Terms and Conditions",
      "Privacy Policy",
    ]);
    expect(container.textContent).toBe(
      "You agree to the Terms and Conditions and Privacy Policy, and to share your information " +
        "with Shop {privacyPolicyLink}.",
    );
  });
});
