import type {Checkout, CheckoutErrorCode} from '@shopify/checkout-kit-react-native';
import {
  CheckoutEventLog,
  checkoutEventCallbacks,
  checkoutEventMarker,
  checkoutFacets,
} from '../checkoutEventLog';

type CheckoutFields = {
  quantity?: number;
  total?: number;
  destination?: string;
  messageCode?: string;
  orderId?: string;
};

/** The checkout the stand-in checkout sends, with the parts its steps change. */
function checkout({
  quantity = 1,
  total = 2000,
  destination,
  messageCode,
  orderId,
}: CheckoutFields = {}): Checkout {
  return {
    id: 'checkout_test_1',
    currency: 'USD',
    status: orderId ? 'completed' : 'incomplete',
    lineItems: [
      {
        id: 'li_1',
        item: {id: 'variant_1', title: 'Test Product', price: 2000},
        quantity,
        totals: [{type: 'total', amount: quantity * 2000}],
      },
    ],
    totals: [{type: 'total', amount: total}],
    links: [],
    ...(destination
      ? {
          fulfillment: {
            methods: [
              {
                id: 'method_1',
                type: 'shipping',
                lineItemIds: ['li_1'],
                selectedDestinationId: destination,
              },
            ],
          },
        }
      : {}),
    ...(messageCode
      ? {
          messages: [
            {type: 'warning', code: messageCode, content: 'Inventory changed.'},
          ],
        }
      : {}),
    ...(orderId ? {order: {id: orderId, permalinkUrl: ''}} : {}),
  } as Checkout;
}

const invalidCart = 'invalid_cart' as CheckoutErrorCode;

describe('checkoutEventMarker', () => {
  it('matches the Maestro flow assertions', () => {
    expect(checkoutEventMarker('complete', 'order_test_1', 1)).toBe(
      'checkout-event-complete:order_test_1:1',
    );
    expect(checkoutEventMarker('update', undefined, 2)).toBe(
      'checkout-event-update:2',
    );
  });
});

describe('checkoutFacets', () => {
  it('names each part of checkout by its key field', () => {
    expect(
      checkoutFacets(
        checkout({
          quantity: 2,
          total: 3500,
          destination: 'destination_1',
          messageCode: 'inventory_updated',
        }),
      ),
    ).toEqual({
      'line-items': '2',
      totals: '3500',
      delivery: 'destination_1',
      messages: 'inventory_updated',
    });
  });

  it('names a part that checkout does not have none', () => {
    const empty = {
      ...checkout(),
      lineItems: [],
      totals: [{type: 'subtotal', amount: 2000}],
      fulfillment: {
        methods: [{id: 'method_1', type: 'shipping', lineItemIds: ['li_1']}],
      },
      messages: [{type: 'info', content: 'No code.'}],
    } as Checkout;

    expect(checkoutFacets(empty)).toEqual({
      'line-items': '0',
      totals: 'none',
      delivery: 'none',
      messages: 'none',
    });
  });
});

describe('CheckoutEventLog', () => {
  it('shows the key field of start, completion and failure', () => {
    const log = new CheckoutEventLog();

    log.recordStart(checkout());
    log.recordCompletion(checkout({orderId: 'order_test_1'}));
    log.recordFailure(invalidCart);

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:1',
      'checkout-event-complete:order_test_1:1',
      'checkout-event-fail:invalid_cart:1',
    ]);
  });

  it('names a completion without an order none', () => {
    const log = new CheckoutEventLog();

    log.recordCompletion(checkout());

    expect(log.getMarkers()).toEqual(['checkout-event-complete:none:1']);
  });

  it('names each update by what changed since the last checkout', () => {
    const log = new CheckoutEventLog();

    log.recordStart(checkout());
    log.recordUpdate(checkout({quantity: 2, total: 4000}));
    log.recordUpdate(checkout({quantity: 2, total: 3500}));
    log.recordUpdate(
      checkout({quantity: 2, total: 3500, destination: 'destination_1'}),
    );
    log.recordUpdate(
      checkout({
        quantity: 2,
        total: 3500,
        destination: 'destination_1',
        messageCode: 'inventory_updated',
      }),
    );

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:1',
      'checkout-event-update:4',
      'checkout-event-line-items:2:1',
      'checkout-event-totals:4000:1',
      'checkout-event-totals:3500:1',
      'checkout-event-delivery:destination_1:1',
      'checkout-event-messages:inventory_updated:1',
    ]);
  });

  it('counts an update that changes nothing', () => {
    const log = new CheckoutEventLog();

    log.recordStart(checkout());
    log.recordUpdate(checkout({total: 1500}));
    log.recordUpdate(checkout({total: 1500}));

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:1',
      'checkout-event-update:2',
      'checkout-event-totals:1500:1',
    ]);
  });

  it('compares an update after a new start with that start', () => {
    const log = new CheckoutEventLog();

    log.recordStart(checkout());
    log.recordUpdate(checkout({quantity: 2, total: 4000}));
    log.recordStart(checkout());
    log.recordUpdate(checkout({quantity: 2, total: 4000}));

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:2',
      'checkout-event-update:2',
      'checkout-event-line-items:2:2',
      'checkout-event-totals:4000:2',
    ]);
  });

  it('counts an event received again', () => {
    const log = new CheckoutEventLog();

    log.recordStart(checkout());
    log.recordFailure(invalidCart);
    log.recordStart(checkout());
    log.recordFailure(invalidCart);

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:2',
      'checkout-event-fail:invalid_cart:2',
    ]);
  });

  it('keeps an event without a key apart from one with a key', () => {
    const log = new CheckoutEventLog();

    log.recordUpdate(checkout());
    log.recordCompletion(checkout());

    expect(log.getMarkers()).toEqual([
      'checkout-event-update:1',
      'checkout-event-line-items:1:1',
      'checkout-event-totals:2000:1',
      'checkout-event-delivery:none:1',
      'checkout-event-messages:none:1',
      'checkout-event-complete:none:1',
    ]);
  });

  it('tells each subscriber about each event until it unsubscribes', () => {
    const log = new CheckoutEventLog();
    const listener = jest.fn();
    const unsubscribe = log.subscribe(listener);

    log.recordStart(checkout());
    unsubscribe();
    log.recordFailure(invalidCart);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the same markers until an event arrives', () => {
    const log = new CheckoutEventLog();
    const before = log.getMarkers();

    expect(log.getMarkers()).toBe(before);

    log.recordStart(checkout());

    expect(log.getMarkers()).not.toBe(before);
  });
});

describe('checkoutEventCallbacks', () => {
  it('passes each callback the kit makes to the log', () => {
    const log = new CheckoutEventLog();
    const {onStart, onUpdate, onComplete, onFail} =
      checkoutEventCallbacks(log);

    onStart?.({checkout: checkout()});
    onUpdate?.({checkout: checkout({quantity: 2, total: 4000})});
    onComplete?.({checkout: checkout({orderId: 'order_test_1'})});
    onFail?.({
      error: {code: invalidCart, message: 'Invalid cart', name: 'Error'},
    });

    expect(log.getMarkers()).toEqual([
      'checkout-event-start:checkout_test_1:1',
      'checkout-event-update:1',
      'checkout-event-line-items:2:1',
      'checkout-event-totals:4000:1',
      'checkout-event-complete:order_test_1:1',
      'checkout-event-fail:invalid_cart:1',
    ]);
  });

  it('leaves dismissal to the app', () => {
    expect(checkoutEventCallbacks(new CheckoutEventLog())).not.toHaveProperty(
      'onDismiss',
    );
  });
});
