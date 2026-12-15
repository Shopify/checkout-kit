import {NativeEventEmitter, NativeModules} from 'react-native';
import {
  PRELOAD_DIAGNOSTIC_EVENT,
  startPreloadDiagnostics,
} from '../preloadDiagnostics';

const NativeEventEmitterMock = NativeEventEmitter as unknown as jest.Mock;

describe('startPreloadDiagnostics', () => {
  afterEach(() => {
    delete NativeModules.E2EPreloadDiagnostics;
    NativeEventEmitterMock.mockClear();
  });

  it('does nothing without the native module', async () => {
    await startPreloadDiagnostics(jest.fn());

    expect(NativeEventEmitterMock).not.toHaveBeenCalled();
  });

  it('listens before it starts the native module, and passes on each diagnostic', async () => {
    const calls: string[] = [];
    const onDiagnostic = jest.fn();
    let emit: (diagnostic: unknown) => void = () => undefined;
    const module = {
      start: jest.fn(async () => {
        calls.push('start');
      }),
    };
    NativeModules.E2EPreloadDiagnostics = module;
    NativeEventEmitterMock.mockImplementationOnce(() => ({
      addListener: (eventName: string, listener: typeof emit) => {
        calls.push(`addListener(${eventName})`);
        emit = listener;
        return {remove: jest.fn()};
      },
    }));

    await startPreloadDiagnostics(onDiagnostic);
    emit('cacheHit');
    emit('stateHeld');
    emit('somethingElse');

    expect(NativeEventEmitterMock).toHaveBeenCalledWith(module);
    expect(calls).toEqual([
      `addListener(${PRELOAD_DIAGNOSTIC_EVENT})`,
      'start',
    ]);
    expect(onDiagnostic.mock.calls).toEqual([['cacheHit'], ['stateHeld']]);
  });

  it('resolves only when the native module has started', async () => {
    let finishStart: () => void = () => undefined;
    NativeModules.E2EPreloadDiagnostics = {
      start: jest.fn(
        () =>
          new Promise<void>(resolve => {
            finishStart = resolve;
          }),
      ),
    };
    NativeEventEmitterMock.mockImplementationOnce(() => ({
      addListener: () => ({remove: jest.fn()}),
    }));
    let started = false;

    const starting = startPreloadDiagnostics(jest.fn()).then(() => {
      started = true;
    });
    await Promise.resolve();

    expect(started).toBe(false);

    finishStart();
    await starting;

    expect(started).toBe(true);
  });
});
