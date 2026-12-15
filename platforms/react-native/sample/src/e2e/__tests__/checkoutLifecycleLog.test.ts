import {
  CheckoutLifecycleLog,
  checkoutDismissedMarker,
  checkoutLifecycleCallbacks,
  checkoutPresentCallsMarker,
} from '../checkoutLifecycleLog';

describe('checkoutDismissedMarker and checkoutPresentCallsMarker', () => {
  it('match the Maestro flow assertions', () => {
    expect(checkoutDismissedMarker(1)).toBe('checkout-dismissed-1');
    expect(checkoutPresentCallsMarker(2)).toBe('checkout-present-calls-2');
  });
});

describe('CheckoutLifecycleLog', () => {
  it('starts both counts at zero', () => {
    const log = new CheckoutLifecycleLog();

    expect(log.getMarkers()).toEqual([
      'checkout-present-calls-0',
      'checkout-dismissed-0',
    ]);
  });

  it('counts present calls and dismissals apart', () => {
    const log = new CheckoutLifecycleLog();

    log.recordPresentCall();
    log.recordPresentCall();
    log.recordDismissal();

    expect(log.getMarkers()).toEqual([
      'checkout-present-calls-2',
      'checkout-dismissed-1',
    ]);
  });

  it('keeps the same markers until a count changes', () => {
    const log = new CheckoutLifecycleLog();
    const before = log.getMarkers();

    expect(log.getMarkers()).toBe(before);

    log.recordDismissal();

    expect(log.getMarkers()).not.toBe(before);
  });

  it('tells each listener about each change until it unsubscribes', () => {
    const log = new CheckoutLifecycleLog();
    const listener = jest.fn();
    const unsubscribe = log.subscribe(listener);

    log.recordPresentCall();
    log.recordDismissal();

    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    log.recordDismissal();

    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('checkoutLifecycleCallbacks', () => {
  it('counts each dismissal the kit reports', () => {
    const log = new CheckoutLifecycleLog();
    const callbacks = checkoutLifecycleCallbacks(log);

    callbacks.onDismiss?.();

    expect(log.getMarkers()).toContain('checkout-dismissed-1');

    callbacks.onDismiss?.();

    expect(log.getMarkers()).toContain('checkout-dismissed-2');
  });

  it('passes no other callback, so it changes nothing else about the presentation', () => {
    expect(
      Object.keys(checkoutLifecycleCallbacks(new CheckoutLifecycleLog())),
    ).toEqual(['onDismiss']);
  });
});
