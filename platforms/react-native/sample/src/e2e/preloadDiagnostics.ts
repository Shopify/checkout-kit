import {NativeEventEmitter, NativeModules} from 'react-native';

/** A preload message that the native SDK logs, which the preload markers count. */
export type PreloadDiagnostic =
  /** The kit presented a ready preload from its cache. */
  | 'cacheHit'
  /** The kit held a presented checkout's preload state until checkout is dismissed. */
  | 'stateHeld';

/** Must stay in step with the event that the sample's native E2E module sends. */
export const PRELOAD_DIAGNOSTIC_EVENT = 'E2EPreloadDiagnostic';

function isPreloadDiagnostic(value: unknown): value is PreloadDiagnostic {
  return value === 'cacheHit' || value === 'stateHeld';
}

/**
 * Starts the sample's native E2E module, which reads the native SDK's preload diagnostics, and
 * passes each one to `onDiagnostic` for as long as the app runs. The SDK logs them only at log
 * level `debug`, which the sample sets. Resolves when the module reads them.
 *
 * On iOS the module installs a logger with `ShopifyCheckout.configure`, which clears any
 * preload. So the app must start it, and wait for it, before it asks for a preload.
 *
 * The React Native API does not report these, so the module reads them where the Swift and
 * Kotlin samples do: from the SDK's logger on iOS, and from the app's own Logcat on Android.
 */
export async function startPreloadDiagnostics(
  onDiagnostic: (diagnostic: PreloadDiagnostic) => void,
): Promise<void> {
  const module = NativeModules.E2EPreloadDiagnostics;

  if (!module) {
    return;
  }

  new NativeEventEmitter(module).addListener(
    PRELOAD_DIAGNOSTIC_EVENT,
    (diagnostic: unknown) => {
      if (isPreloadDiagnostic(diagnostic)) {
        onDiagnostic(diagnostic);
      }
    },
  );
  await module.start();
}
