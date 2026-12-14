import type {
  Checkout,
  CheckoutErrorCode,
  PresentCallbacks,
} from '@shopify/checkout-kit-react-native';

export const CHECKOUT_EVENT_MARKER_PREFIX = 'checkout-event-';

/**
 * Names a checkout event the app received as `checkout-event-<event>:<key>:<count>`: the event,
 * one key field from it, and how many times the app received that event with that key. The count
 * lets a flow check that an event the kit passed once reached the app once.
 */
export function checkoutEventMarker(
  event: string,
  key: string | undefined,
  count: number,
): string {
  const name = key === undefined ? event : `${event}:${key}`;

  return `${CHECKOUT_EVENT_MARKER_PREFIX}${name}:${count}`;
}

const FACETS = ['line-items', 'totals', 'delivery', 'messages'] as const;

type Facet = (typeof FACETS)[number];
type Facets = Record<Facet, string>;

/** The key field of each part of checkout that an update can change. */
export function checkoutFacets(checkout: Checkout): Facets {
  const quantity = checkout.lineItems.reduce(
    (sum, lineItem) => sum + lineItem.quantity,
    0,
  );
  const total = checkout.totals.find(({type}) => type === 'total')?.amount;
  const destinations = (checkout.fulfillment?.methods ?? []).flatMap(
    ({selectedDestinationId}) =>
      selectedDestinationId ? [selectedDestinationId] : [],
  );
  const messages = (checkout.messages ?? []).flatMap(({code}) =>
    code ? [code] : [],
  );

  return {
    'line-items': String(quantity),
    totals: total === undefined ? 'none' : String(total),
    delivery: destinations.length > 0 ? destinations.join('+') : 'none',
    messages: messages.length > 0 ? messages.join('+') : 'none',
  };
}

type Received = {event: string; key: string | undefined; count: number};

/**
 * Records the checkout events the kit passed to the app, for the E2E tests to read.
 *
 * The kit passes the line items, totals, delivery and messages changes to the app as one update
 * callback. The log counts each callback as `update`, and also names it by what changed since the
 * last checkout state it saw.
 */
export class CheckoutEventLog {
  /** Keeps the order in which each event and key first arrived. */
  private received = new Map<string, Received>();
  private latest: Partial<Facets> = {};
  private markers: string[] = [];
  private listeners = new Set<() => void>();

  /** The identifiers to show, in the order their events first arrived. */
  getMarkers = (): string[] => this.markers;

  /** Calls `listener` each time an event arrives, until the returned function runs. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  recordStart(checkout: Checkout) {
    this.latest = checkoutFacets(checkout);
    this.record('start', checkout.id);
  }

  recordUpdate(checkout: Checkout) {
    // Count the callback itself, so a change that never arrived or arrived twice shows even
    // when the facets that follow it look the same.
    this.record('update', undefined);

    const facets = checkoutFacets(checkout);
    for (const facet of FACETS) {
      if (this.latest[facet] !== facets[facet]) {
        this.record(facet, facets[facet]);
      }
    }
    this.latest = facets;
  }

  recordCompletion(checkout: Checkout) {
    this.latest = checkoutFacets(checkout);
    this.record('complete', checkout.order?.id ?? 'none');
  }

  recordFailure(code: CheckoutErrorCode) {
    this.record('fail', code);
  }

  private record(event: string, key: string | undefined) {
    const id = JSON.stringify([event, key ?? null]);
    const received = this.received.get(id) ?? {event, key, count: 0};
    received.count += 1;
    this.received.set(id, received);

    this.markers = Array.from(this.received.values(), entry =>
      checkoutEventMarker(entry.event, entry.key, entry.count),
    );
    this.listeners.forEach(listener => listener());
  }
}

export const checkoutEventLog = new CheckoutEventLog();

/**
 * The callbacks that pass the events of a checkout the E2E controller presents to the log.
 *
 * Dismissal ends the presentation and carries no checkout, so the log leaves it out.
 */
export function checkoutEventCallbacks(
  log: CheckoutEventLog = checkoutEventLog,
): PresentCallbacks {
  return {
    onStart: ({checkout}) => log.recordStart(checkout),
    onUpdate: ({checkout}) => log.recordUpdate(checkout),
    onComplete: ({checkout}) => log.recordCompletion(checkout),
    onFail: ({error}) => log.recordFailure(error.code),
  };
}
