import type {PreloadState} from '@shopify/checkout-kit-react-native';
import {
  startPreloadDiagnostics,
  type PreloadDiagnostic,
} from './preloadDiagnostics';

/**
 * The cart preload's readiness when the kit held its state for a presented checkout: `none`
 * before the kit holds one, and `late` when the diagnostic arrived only after dismissal, so it
 * cannot show the state during checkout.
 */
export type PreloadWhenHeld = 'none' | 'late' | 'ready' | 'not-ready';

/** What the preload markers show. */
export type PreloadObservationSnapshot = {
  /** The markers show once the app handled its first control link. */
  observing: boolean;
  /** How many `preloadStandIn` links the app handled. */
  standInRequests: number;
  /** The stand-in preload's latest state, or `undefined` before its first report. */
  standInState?: PreloadState;
  /** The latest state of the cart's preload of its real checkout. */
  cartState: PreloadState;
  /** How many times the kit presented a ready preload from its cache. */
  cacheHits: number;
  whenHeld: PreloadWhenHeld;
};

function readiness(state: PreloadState): 'ready' | 'not-ready' {
  return state.type === 'ready' ? 'ready' : 'not-ready';
}

function statusValue(state: PreloadState | undefined): string {
  if (!state) {
    return 'none';
  }

  switch (state.type) {
    case 'idle':
      // React Native's preload returns a subscription for every call. When the kit starts no
      // preload, as with preloading turned off, its only report is `idle` with no reason. The
      // Swift and Kotlin samples show that case as `none`: the kit returned no preload.
      return state.reason === undefined ? 'none' : `idle-${state.reason}`;
    case 'loading':
    case 'ready':
      return state.type;
    case 'failed':
      switch (state.reason) {
        case 'httpError':
          return state.statusCode === undefined
            ? 'failed-http'
            : `failed-http-${state.statusCode}`;
        case 'navigationFailed':
          return 'failed-navigation';
        case 'webContentUnavailable':
          return 'failed-web-content';
        case 'protocolError':
          return 'failed-protocol';
        default:
          return 'failed-unknown';
      }
  }
}

/** The stand-in preload's state, with its reason. */
export function preloadStatusMarker(state: PreloadState | undefined): string {
  return `preload-status-${statusValue(state)}`;
}

/**
 * A count lets a flow wait until the app handled a second preload link, before it reads the
 * state that preload reports.
 */
export function preloadRequestedMarker(requests: number): string {
  return `preload-requested-${requests}`;
}

/**
 * A count, rather than a flag, lets a flow tell the first presentation's hit apart from a later
 * presentation that reuses the same preloaded checkout.
 */
export function preloadCacheHitMarker(hits: number): string {
  return `preload-cache-hit-${hits}`;
}

/** Whether the cart's preload of its real checkout is ready. */
export function preloadStateMarker(state: PreloadState): string {
  return `preload-state-${readiness(state)}`;
}

/** The cart preload's readiness when the kit held its state, and now. */
export function preloadWhenHeldMarker(
  whenHeld: PreloadWhenHeld,
  now: PreloadState,
): string {
  return `preload-when-held-${whenHeld}-now-${readiness(now)}`;
}

/**
 * Collects what the preload markers show: the states that the kit reports to the app, and the
 * diagnostics that the native SDK logs.
 */
export class PreloadObservation {
  private snapshot: PreloadObservationSnapshot = {
    observing: false,
    standInRequests: 0,
    cartState: {type: 'idle'},
    cacheHits: 0,
    whenHeld: 'none',
  };
  private listeners = new Set<() => void>();
  /** The latest state of the preload that the app asked for last, of the cart or the stand-in. */
  private latestState: PreloadState | undefined;
  private checkoutDismissed = false;
  private started: Promise<void> | undefined;

  constructor(
    private readonly startDiagnostics: (
      onDiagnostic: (diagnostic: PreloadDiagnostic) => void,
    ) => Promise<void> = startPreloadDiagnostics,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PreloadObservationSnapshot => this.snapshot;

  /**
   * Shows the markers, and starts to read the native SDK's diagnostics. Resolves when it reads
   * them. Later calls return the same promise.
   */
  start(): Promise<void> {
    if (!this.started) {
      this.update({observing: true});
      this.started = this.startDiagnostics(diagnostic =>
        this.recordDiagnostic(diagnostic),
      );
    }

    return this.started;
  }

  /** Returns the number of the request, which its state reports must name. */
  recordStandInRequest(): number {
    const request = this.snapshot.standInRequests + 1;

    this.latestState = undefined;
    this.update({standInRequests: request, standInState: undefined});

    return request;
  }

  /** Records a stand-in preload's state while it is the latest request. */
  recordStandInState(request: number, state: PreloadState): void {
    if (request !== this.snapshot.standInRequests) {
      return;
    }

    this.latestState = state;
    this.update({standInState: state});
  }

  recordCartState(state: PreloadState): void {
    this.latestState = state;
    this.update({cartState: state});
  }

  recordCheckoutPresented(): void {
    this.checkoutDismissed = false;
    this.update({whenHeld: 'none'});
  }

  recordCheckoutDismissed(): void {
    this.checkoutDismissed = true;
  }

  recordDiagnostic(diagnostic: PreloadDiagnostic): void {
    switch (diagnostic) {
      case 'cacheHit':
        // The Android SDK also logs a hit on a preload that is still loading. The samples
        // count only hits on a ready preload.
        if (this.latestState?.type === 'ready') {
          this.update({cacheHits: this.snapshot.cacheHits + 1});
        }
        break;
      case 'stateHeld':
        this.update({
          whenHeld: this.checkoutDismissed
            ? 'late'
            : readiness(this.snapshot.cartState),
        });
        break;
    }
  }

  private update(changes: Partial<PreloadObservationSnapshot>): void {
    this.snapshot = {...this.snapshot, ...changes};
    this.listeners.forEach(listener => listener());
  }
}

/** The one observation that the sample's E2E code and its cart report to. */
export const preloadObservation = new PreloadObservation();
