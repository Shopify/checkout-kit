import {readFileSync} from 'node:fs';

import {describe, expect, it, vi} from 'vitest';

import {createCheckoutKitTelemetryForTesting} from '../src/client';
import type {TelemetryProduct} from '../src/types';

// Every value of `TelemetryProduct`: the type below fails when one is missing here.
const PRODUCTS = [
  'checkout_kit',
  'accelerated_checkouts',
  'customer_auth',
  'shop_pay',
  'universal_checkout',
] as const satisfies readonly TelemetryProduct[];

const listsEveryProduct: [Exclude<TelemetryProduct, (typeof PRODUCTS)[number]>] extends [never]
  ? true
  : false = true;

/** The values in the contract's `product` bullet, which can wrap. */
function contractProducts(): string[] {
  const contract = readFileSync(
    new URL('../../../../shared/telemetry/contract/metrics.md', import.meta.url),
    'utf8',
  );
  const bullet = /^- `product`: ((?:.|\n {2})+)/m.exec(contract)?.[1] ?? '';
  return [...bullet.matchAll(/`([^`]+)`/g)].map(([, value]) => value!);
}

describe('product', () => {
  it('has the values the metrics contract lists', () => {
    expect(listsEveryProduct).toBe(true);
    expect(contractProducts().sort()).toEqual([...PRODUCTS].sort());
  });

  it('takes only those values', () => {
    const fetch = vi.fn().mockResolvedValue({ok: true});
    for (const product of PRODUCTS) {
      createCheckoutKitTelemetryForTesting({sdkVersion: '1.2.3', product, fetch});
    }
    // @ts-expect-error The metrics contract does not list this product.
    createCheckoutKitTelemetryForTesting({sdkVersion: '1.2.3', product: 'checkout', fetch});
    expect(fetch).not.toHaveBeenCalled();
  });
});
