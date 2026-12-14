import React, {useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';
import {initialWindowMetrics} from 'react-native-safe-area-context';
import {
  checkoutLifecycleLog,
  type CheckoutLifecycleLog,
} from './checkoutLifecycleLog';

type CheckoutLifecycleMarkersProps = {
  log?: CheckoutLifecycleLog;
};

/**
 * Shows the {@link CheckoutLifecycleLog} counts as 1 point elements above the app's screens, so a
 * flow finds them on whichever screen the app shows once checkout closes.
 *
 * It takes no touches and draws nothing.
 */
export function CheckoutLifecycleMarkers({
  log = checkoutLifecycleLog,
}: CheckoutLifecycleMarkersProps) {
  const markers = useSyncExternalStore(log.subscribe, log.getMarkers);

  return (
    <View style={[styles.row, {top: topInset()}]}>
      {markers.map(marker => (
        <View key={marker} accessible testID={marker} style={styles.marker} />
      ))}
    </View>
  );
}

/** Places the row just below the status bar, as the Swift and Kotlin samples do. */
function topInset(): number {
  return initialWindowMetrics?.insets.top ?? 0;
}

const styles = StyleSheet.create({
  // At the right edge, so other marker rows at the left edge cannot hide these elements. A point
  // apart, so no element hides another.
  row: {
    position: 'absolute',
    right: 0,
    flexDirection: 'row',
    gap: 1,
    paddingRight: 1,
    pointerEvents: 'none',
  },
  marker: {
    width: 1,
    height: 1,
  },
});
