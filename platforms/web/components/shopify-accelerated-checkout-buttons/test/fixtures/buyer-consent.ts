import type { WalletBuyerConsent } from "../../src/wallets-buyer-consent";

/** The bootstrap's English subscription notice, parsed, with a synthetic policy URL. */
export const TEST_BUYER_CONSENT: WalletBuyerConsent = Object.freeze({
  subscription: Object.freeze({
    text: "This item is a deferred, subscription, or recurring purchase. By continuing, I agree to the {cancellationPolicyLink} and authorize you to charge my payment method.",
    links: Object.freeze({
      cancellationPolicyLink: Object.freeze({
        label: "cancellation policy",
        url: "https://checkout.example.com/1/policies/subscription-policy.html?locale=en",
      }),
    }),
  }),
});

/** A Managed Markets buyer's notice, parsed, with synthetic merchant-of-record URLs. */
export const TEST_MANAGED_MARKETS_CONSENT: WalletBuyerConsent = Object.freeze({
  ...TEST_BUYER_CONSENT,
  managedMarkets: Object.freeze({
    text: "By placing your order, you agree to purchase from the merchant of record, subject to its {termsAndConditionsLink} and {privacyPolicyLink}, and to share your information with Example Store.",
    links: Object.freeze({
      termsAndConditionsLink: Object.freeze({
        label: "Terms and Conditions",
        url: "https://merchant-of-record.example.com/terms",
      }),
      privacyPolicyLink: Object.freeze({
        label: "Privacy Policy",
        url: "https://merchant-of-record.example.com/privacy",
      }),
    }),
  }),
});
