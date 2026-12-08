import React, {useEffect, useState} from 'react';
import {
  AppRegistry,
  Button,
  Text,
  TurboModuleRegistry,
  View,
} from 'react-native';
import {AcceleratedCheckoutButtons} from '@shopify/checkout-kit-react-native';

function configureAcceleratedCheckouts(storefrontDomain) {
  return TurboModuleRegistry.getEnforcing(
    'ShopifyCheckoutKit',
  ).configureAcceleratedCheckouts(
    storefrontDomain,
    'swiftpm-consumer-token',
    null,
    null,
    null,
    null,
    [],
    [],
  );
}

function Consumer() {
  const [moduleReady, setModuleReady] = useState(false);
  const [viewReady, setViewReady] = useState(false);
  const [configurationUpdated, setConfigurationUpdated] = useState(false);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    async function configure() {
      try {
        const native = TurboModuleRegistry.getEnforcing('ShopifyCheckoutKit');
        const config = await native.setConfig({
          title: 'SwiftPM configuration applied',
          preloading: false,
          telemetry: false,
        });
        if (
          config.title !== 'SwiftPM configuration applied' ||
          native.getConfig().title !== config.title
        ) {
          throw new Error('Native configuration did not round-trip');
        }
        if (!configureAcceleratedCheckouts('example.invalid')) {
          throw new Error('Native accelerated configuration was not applied');
        }
        setModuleReady(true);
      } catch (error) {
        setFailure(String(error));
      }
    }
    configure();
  }, []);

  return (
    <View style={{flex: 1, padding: 32}}>
      {moduleReady && (
        <Text testID="native-module-ready">SwiftPM configuration applied</Text>
      )}
      {viewReady && (
        <Text testID="native-view-ready">Native view event received</Text>
      )}
      {configurationUpdated && (
        <Text testID="configuration-updated">Configuration updated</Text>
      )}
      <Text testID="failure">{failure}</Text>
      <Button
        testID="update-configuration"
        title="Update configuration"
        onPress={() => {
          if (configureAcceleratedCheckouts('updated.example.invalid')) {
            setConfigurationUpdated(true);
          }
        }}
      />
      {moduleReady && (
        <AcceleratedCheckoutButtons
          variantId="gid://shopify/ProductVariant/1"
          getCart={() => undefined}
          onRenderStateChange={() => setViewReady(true)}
        />
      )}
    </View>
  );
}

AppRegistry.registerComponent('CheckoutKitSwiftPMConsumer', () => Consumer);
