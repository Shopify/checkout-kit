import type {PreloadState} from '@shopify/checkout-kit-react-native';
import {
  PreloadObservation,
  preloadCacheHitMarker,
  preloadRequestedMarker,
  preloadStateMarker,
  preloadStatusMarker,
  preloadWhenHeldMarker,
} from '../preloadObservation';
import type {PreloadDiagnostic} from '../preloadDiagnostics';

const READY: PreloadState = {type: 'ready'};
const LOADING: PreloadState = {type: 'loading'};
const INVALIDATED: PreloadState = {type: 'idle', reason: 'invalidated'};

function observation() {
  let report: ((diagnostic: PreloadDiagnostic) => void) | undefined;
  const subject = new PreloadObservation(async onDiagnostic => {
    report = onDiagnostic;
  });

  return {
    subject,
    report: (diagnostic: PreloadDiagnostic) => report?.(diagnostic),
  };
}

describe('preload markers', () => {
  it.each<[PreloadState | undefined, string]>([
    [undefined, 'preload-status-none'],
    [{type: 'idle'}, 'preload-status-none'],
    [{type: 'idle', reason: 'expired'}, 'preload-status-idle-expired'],
    [INVALIDATED, 'preload-status-idle-invalidated'],
    [LOADING, 'preload-status-loading'],
    [READY, 'preload-status-ready'],
    [
      {type: 'failed', reason: 'httpError', statusCode: 404},
      'preload-status-failed-http-404',
    ],
    [{type: 'failed', reason: 'httpError'}, 'preload-status-failed-http'],
    [
      {type: 'failed', reason: 'navigationFailed'},
      'preload-status-failed-navigation',
    ],
    [
      {type: 'failed', reason: 'webContentUnavailable'},
      'preload-status-failed-web-content',
    ],
    [
      {type: 'failed', reason: 'protocolError'},
      'preload-status-failed-protocol',
    ],
    [{type: 'failed', reason: 'unknown'}, 'preload-status-failed-unknown'],
  ])('shows the stand-in preload state %j as %s', (state, marker) => {
    expect(preloadStatusMarker(state)).toBe(marker);
  });

  it('counts requests and cache hits', () => {
    expect(preloadRequestedMarker(2)).toBe('preload-requested-2');
    expect(preloadCacheHitMarker(0)).toBe('preload-cache-hit-0');
  });

  it('shows whether the cart preload is ready', () => {
    expect(preloadStateMarker(READY)).toBe('preload-state-ready');
    expect(preloadStateMarker(LOADING)).toBe('preload-state-not-ready');
  });

  it('shows the cart preload readiness when held and now', () => {
    expect(preloadWhenHeldMarker('ready', INVALIDATED)).toBe(
      'preload-when-held-ready-now-not-ready',
    );
    expect(preloadWhenHeldMarker('none', READY)).toBe(
      'preload-when-held-none-now-ready',
    );
  });
});

describe('PreloadObservation', () => {
  it('starts observing and reading diagnostics once', async () => {
    const startDiagnostics = jest.fn(async () => undefined);
    const subject = new PreloadObservation(startDiagnostics);
    const listener = jest.fn();
    subject.subscribe(listener);

    expect(subject.getSnapshot().observing).toBe(false);

    const first = subject.start();
    const second = subject.start();

    expect(second).toBe(first);
    await first;
    expect(subject.getSnapshot().observing).toBe(true);
    expect(startDiagnostics).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops notifying a listener that unsubscribed', () => {
    const {subject} = observation();
    const listener = jest.fn();

    subject.subscribe(listener)();
    subject.start();

    expect(listener).not.toHaveBeenCalled();
  });

  it('records the state of the latest stand-in request only', () => {
    const {subject} = observation();

    const first = subject.recordStandInRequest();
    subject.recordStandInState(first, READY);
    const second = subject.recordStandInRequest();

    expect(subject.getSnapshot()).toMatchObject({standInRequests: 2});
    expect(subject.getSnapshot().standInState).toBeUndefined();

    subject.recordStandInState(first, INVALIDATED);
    subject.recordStandInState(second, LOADING);

    expect(subject.getSnapshot().standInState).toEqual(LOADING);
  });

  it('counts a cache hit only while the latest preload is ready', () => {
    const {subject, report} = observation();
    subject.start();

    const request = subject.recordStandInRequest();
    subject.recordStandInState(request, LOADING);
    report('cacheHit');

    expect(subject.getSnapshot().cacheHits).toBe(0);

    subject.recordStandInState(request, READY);
    report('cacheHit');
    report('cacheHit');

    expect(subject.getSnapshot().cacheHits).toBe(2);

    subject.recordStandInRequest();
    report('cacheHit');

    expect(subject.getSnapshot().cacheHits).toBe(2);
  });

  it('counts cache hits on the cart preload', () => {
    const {subject, report} = observation();
    subject.start();

    subject.recordCartState(READY);
    report('cacheHit');

    expect(subject.getSnapshot()).toMatchObject({
      cacheHits: 1,
      cartState: READY,
    });
  });

  it('records the cart preload readiness when the kit holds its state during checkout', () => {
    const {subject, report} = observation();
    subject.start();
    subject.recordCartState(READY);

    subject.recordCheckoutPresented();
    report('stateHeld');
    subject.recordCartState(INVALIDATED);
    subject.recordCheckoutDismissed();

    expect(subject.getSnapshot()).toMatchObject({
      whenHeld: 'ready',
      cartState: INVALIDATED,
    });
  });

  it('records a held state that the diagnostic reports after dismissal as late', () => {
    const {subject, report} = observation();
    subject.start();
    subject.recordCartState(READY);

    subject.recordCheckoutPresented();
    subject.recordCheckoutDismissed();
    report('stateHeld');

    expect(subject.getSnapshot().whenHeld).toBe('late');
  });

  it('resets the held state for each presentation', () => {
    const {subject, report} = observation();
    subject.start();
    subject.recordCartState(LOADING);
    subject.recordCheckoutPresented();
    report('stateHeld');

    expect(subject.getSnapshot().whenHeld).toBe('not-ready');

    subject.recordCheckoutPresented();

    expect(subject.getSnapshot().whenHeld).toBe('none');
  });
});
