# Telemetry

`<shopify-accelerated-checkout-buttons>` sends anonymous diagnostic metrics to Shopify, as the
other Checkout Kit elements do. The metrics tell Shopify if the buttons rendered, how long their
setup took, and which errors occurred. They never include cart IDs, access tokens, buyer data, or
order, customer or shop identifiers.

## Turn off the element's metrics

Set the `telemetry` attribute or property to `false`, or pass `telemetry: false` to `configure()`:

```html
<shopify-accelerated-checkout-buttons telemetry="false"></shopify-accelerated-checkout-buttons>
```

```ts
buttons.telemetry = false;
// or
buttons.configure({ telemetry: false });
```

| Attribute   | Property    | Default | Description                                                            |
| ----------- | ----------- | ------- | ---------------------------------------------------------------------- |
| `telemetry` | `telemetry` | `true`  | Set to `false` to turn off the element's anonymous diagnostic metrics. |

The property and the attribute are reflected. Only `false`, in any letter case, turns the metrics
off. Any other attribute value, or no attribute, keeps them on. Set the property to `null` or
`undefined` to remove the attribute. `configure()` sets the property: a `telemetry` of `null` or
`undefined` in the patch removes the attribute, and a patch without `telemetry` leaves it as it is.

While `telemetry` is `false`, the element records and sends no metrics. If you change it to
`false` after the element has been on the page, the element also discards the measurements that
it has not sent yet. Turning the metrics off changes nothing else about the element.

## What `telemetry="false"` doesn't turn off

The element loads the wallet buttons from Shopify, from `https://cdn.shopify.com`. The wallet
buttons send their own metrics, logs, error reports and analytics events to Shopify. The
`telemetry` attribute doesn't turn those off, and the element has no setting that does.
