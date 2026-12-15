jest.unmock('react-native');

import React from 'react';
import {act, render} from '@testing-library/react-native';
import {CheckoutLifecycleLog} from '../checkoutLifecycleLog';
import {CheckoutLifecycleMarkers} from '../CheckoutLifecycleMarkers';

jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: {
    frame: {x: 0, y: 0, width: 390, height: 844},
    insets: {top: 47, right: 0, bottom: 34, left: 0},
  },
}));

describe('CheckoutLifecycleMarkers', () => {
  it('shows both counts from zero and follows each change', () => {
    const log = new CheckoutLifecycleLog();
    const screen = render(<CheckoutLifecycleMarkers log={log} />);

    expect(screen.getByTestId('checkout-present-calls-0')).toBeTruthy();
    expect(screen.getByTestId('checkout-dismissed-0')).toBeTruthy();

    act(() => log.recordPresentCall());
    act(() => log.recordDismissal());

    expect(screen.queryByTestId('checkout-present-calls-0')).toBeNull();
    expect(screen.queryByTestId('checkout-dismissed-0')).toBeNull();
    expect(screen.getByTestId('checkout-present-calls-1')).toBeTruthy();
    expect(screen.getByTestId('checkout-dismissed-1')).toBeTruthy();
  });

  it('keeps the markers below the status bar and out of the way of touches', () => {
    const screen = render(
      <CheckoutLifecycleMarkers log={new CheckoutLifecycleLog()} />,
    );

    const row = screen.getByTestId('checkout-dismissed-0').parent?.parent;

    expect(row?.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({position: 'absolute', pointerEvents: 'none'}),
        {top: 47},
      ]),
    );
  });
});
