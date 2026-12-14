jest.unmock('react-native');

import React from 'react';
import {act, render} from '@testing-library/react-native';
import type {Checkout} from '@shopify/checkout-kit-react-native';
import {CheckoutEventLog} from '../checkoutEventLog';
import {CheckoutEventMarkers} from '../CheckoutEventMarkers';

jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: {
    frame: {x: 0, y: 0, width: 390, height: 844},
    insets: {top: 47, right: 0, bottom: 34, left: 0},
  },
}));

const startedCheckout = {
  id: 'checkout_test_1',
  currency: 'USD',
  status: 'incomplete',
  lineItems: [],
  totals: [],
  links: [],
} as unknown as Checkout;

describe('CheckoutEventMarkers', () => {
  it('shows an element for each marker as events arrive', () => {
    const log = new CheckoutEventLog();
    const screen = render(<CheckoutEventMarkers log={log} />);

    expect(screen.queryByTestId(/^checkout-event-/)).toBeNull();

    act(() => log.recordStart(startedCheckout));

    expect(
      screen.getByTestId('checkout-event-start:checkout_test_1:1'),
    ).toBeTruthy();

    act(() => log.recordStart(startedCheckout));

    expect(
      screen.queryByTestId('checkout-event-start:checkout_test_1:1'),
    ).toBeNull();
    expect(
      screen.getByTestId('checkout-event-start:checkout_test_1:2'),
    ).toBeTruthy();
  });

  it('keeps the markers below the status bar and out of the way of touches', () => {
    const log = new CheckoutEventLog();
    log.recordStart(startedCheckout);
    const screen = render(<CheckoutEventMarkers log={log} />);

    const row = screen.getByTestId('checkout-event-start:checkout_test_1:1')
      .parent?.parent;

    expect(row?.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({position: 'absolute', pointerEvents: 'none'}),
        {top: 47},
      ]),
    );
  });
});
