import React, {useSyncExternalStore} from 'react';
import {StyleSheet, View} from 'react-native';
import {initialWindowMetrics} from 'react-native-safe-area-context';
import {checkoutEventLog, type CheckoutEventLog} from './checkoutEventLog';

type CheckoutEventMarkersProps = {
  log?: CheckoutEventLog;
};

/**
 * Shows each {@link CheckoutEventLog} identifier as a 1 point element above the app's screens, so
 * a flow finds it on whichever screen the app shows once checkout closes.
 *
 * It takes no touches and draws nothing.
 */
export function CheckoutEventMarkers({
  log = checkoutEventLog,
}: CheckoutEventMarkersProps) {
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
  // A point apart, so no element hides another.
  row: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
    gap: 1,
    paddingLeft: 1,
    pointerEvents: 'none',
  },
  marker: {
    width: 1,
    height: 1,
  },
});
