import type {PresentCallbacks} from '@shopify/checkout-kit-react-native';

export const CHECKOUT_DISMISSED_MARKER_PREFIX = 'checkout-dismissed-';
export const CHECKOUT_PRESENT_CALLS_MARKER_PREFIX = 'checkout-present-calls-';

/**
 * Names how many times the kit reported a dismissal as `checkout-dismissed-<count>`.
 *
 * A count, rather than a flag, lets a flow tell one dismissal callback apart from two, and the
 * first presentation's dismissal apart from a later one's.
 */
export function checkoutDismissedMarker(dismissals: number): string {
  return `${CHECKOUT_DISMISSED_MARKER_PREFIX}${dismissals}`;
}

/**
 * Names how many times the control link called the kit's `present` as
 * `checkout-present-calls-<count>`.
 *
 * A flow that opens checkout while it is open checks this count, so that a control link the app
 * did not receive cannot pass for one that the kit ignored.
 */
export function checkoutPresentCallsMarker(presentCalls: number): string {
  return `${CHECKOUT_PRESENT_CALLS_MARKER_PREFIX}${presentCalls}`;
}

/**
 * Counts the calls that the control link makes to the kit's `present`, and the dismissals that
 * the kit reports for those checkouts, for the E2E tests to read.
 */
export class CheckoutLifecycleLog {
  private presentCalls = 0;
  private dismissals = 0;
  private markers = this.currentMarkers();
  private listeners = new Set<() => void>();

  /** The identifiers to show: the present call count, then the dismissal count. */
  getMarkers = (): string[] => this.markers;

  /** Calls `listener` each time a count changes, until the returned function runs. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  recordPresentCall() {
    this.presentCalls += 1;
    this.changed();
  }

  recordDismissal() {
    this.dismissals += 1;
    this.changed();
  }

  private currentMarkers(): string[] {
    return [
      checkoutPresentCallsMarker(this.presentCalls),
      checkoutDismissedMarker(this.dismissals),
    ];
  }

  private changed() {
    this.markers = this.currentMarkers();
    this.listeners.forEach(listener => listener());
  }
}

export const checkoutLifecycleLog = new CheckoutLifecycleLog();

/**
 * The callbacks that pass each dismissal of a checkout the E2E controller presents to the log.
 *
 * The kit calls `onDismiss` when the buyer closes checkout. It does not call it when the app
 * closes checkout with `dismiss()`.
 */
export function checkoutLifecycleCallbacks(
  log: CheckoutLifecycleLog = checkoutLifecycleLog,
): PresentCallbacks {
  return {
    onDismiss: () => log.recordDismissal(),
  };
}
