import React, {useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';
import {initialWindowMetrics} from 'react-native-safe-area-context';
import {
  preloadCacheHitMarker,
  preloadObservation,
  preloadRequestedMarker,
  preloadStateMarker,
  preloadStatusMarker,
  preloadWhenHeldMarker,
} from './preloadObservation';

/**
 * Shows the preload markers on every screen, so a flow can read them after checkout closes.
 *
 * The markers show only after the app handled a control link, so they add nothing to the app
 * outside E2E runs. The stand-in markers wait for the first `preloadStandIn` link, as on the
 * Swift and Kotlin samples.
 */
export function PreloadMarkerView() {
  const {
    observing,
    standInRequests,
    standInState,
    cartState,
    cacheHits,
    whenHeld,
  } = useSyncExternalStore(
    preloadObservation.subscribe,
    preloadObservation.getSnapshot,
  );

  if (!observing) {
    return null;
  }

  // Each slot keeps its view while its marker changes.
  const markers: Array<[slot: string, marker: string]> = [
    ['state', preloadStateMarker(cartState)],
    ['when-held', preloadWhenHeldMarker(whenHeld, cartState)],
    ['cache-hit', preloadCacheHitMarker(cacheHits)],
  ];

  if (standInRequests > 0) {
    markers.push(
      ['requested', preloadRequestedMarker(standInRequests)],
      ['status', preloadStatusMarker(standInState)],
    );
  }

  return (
    <View pointerEvents="none" style={[styles.markers, aboveSystemBars]}>
      {markers.map(([slot, marker]) => (
        // A view with no content is not an accessibility element, and it can be flattened
        // away. Either hides its test ID from Maestro.
        <View
          key={slot}
          testID={marker}
          accessible
          collapsable={false}
          style={styles.marker}
        />
      ))}
    </View>
  );
}

// The app draws under the system bars, and Maestro skips a marker that a system bar covers.
const aboveSystemBars = {bottom: initialWindowMetrics?.insets.bottom ?? 0};

const styles = StyleSheet.create({
  // The bottom left corner, as on the Swift sample. The markers take no touches.
  markers: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
  },
  marker: {
    width: 1,
    height: 1,
  },
});
