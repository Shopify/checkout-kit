# Content Security Policy for the buttons' telemetry and error reporting

`<shopify-accelerated-checkout-buttons>` and the wallet buttons it loads from Shopify send metrics,
logs, error reports and analytics events from the buyer's browser with `fetch`. A storefront with a
Content Security Policy must allow these hosts in `connect-src`:

| Host | What it receives |
| --- | --- |
| `https://otlp-http-production.shopifysvc.com` | Metrics and logs, as OpenTelemetry (OTLP) over HTTP |
| `https://error-analytics-production.shopifysvc.com` | Error reports |
| `https://error-analytics-sessions-production.shopifysvc.com` | Error-reporting sessions, one when the buttons load |
| `https://monorail-edge.shopifysvc.com` | Analytics events |

None of these hosts loads a script or a frame, so they add nothing to `script-src` or
`frame-src`.

This page lists only the hosts for telemetry and error reporting. The buttons need more hosts to
render. The element loads its wallet buttons from `https://cdn.shopify.com`, so `script-src` must
allow that host, and it requests its wallet setup from the domain in its `store-domain` attribute,
so `connect-src` must allow that domain too. Each wallet provider, such as Apple Pay, Google Pay,
PayPal or Amazon Pay, also needs its own hosts for its button to render. This page doesn't list
them.

The buttons also need inline styles: `style-src` must allow `'unsafe-inline'`. The element adds
inline styles, and so do the wallet buttons it loads from Shopify and the wallet providers' own
buttons. Most storefronts already allow them. A policy that blocks them leaves the wallet buttons
unstyled, and they may not render correctly.

For buyers in markets that Managed Markets manages, the buyer consent notice's dialog frames the
merchant of record's pages, so `frame-src` must allow their hosts. They're listed in
[Buyer consent notice](buyer-consent.md#managed-markets).

## Check your policy

Frameworks and CSP helpers, Hydrogen's included, start from their own defaults, which may allow
some, all or none of these hosts. Check the `Content-Security-Policy` header your storefront sends,
and add any host above that its `connect-src` doesn't already allow. A wildcard source such as
`https://*.shopifysvc.com` also allows them.

## Without these hosts

The buttons still work, but the browser blocks every report:

- Shopify gets none of the buttons' metrics, logs, error reports and analytics events from the
  store, so it can't see when the buttons fail there.
- The browser logs a CSP violation for each blocked request. The element keeps up to 128
  measurements and tries again, up to 15 minutes apart, and drops new ones when it is full.
