type Listener = {eventName: string; callback: (data: any) => void};

function createMockEmitter() {
  let listeners: Listener[] = [];

  const addListener = jest.fn(
    (eventName: string, callback: (data: any) => void) => {
      listeners.push({eventName, callback});
      return {remove: jest.fn()};
    },
  );

  const removeAllListeners = jest.fn((eventName?: string) => {
    if (eventName) {
      listeners = listeners.filter(l => l.eventName !== eventName);
    } else {
      listeners = [];
    }
  });

  const emit = jest.fn((eventName: string, data: any) => {
    const callbacks = listeners
      .filter(l => l.eventName === eventName)
      .map(l => l.callback);
    callbacks.forEach(cb => cb(data));
    // Clear listeners after emit to avoid cross-test leakage
    listeners = [];
  });

  return {addListener, removeAllListeners, emit};
}

const requireNativeComponent = (..._args: any[]) => {
  const React = require('react');
  return (props: any) =>
    React.createElement('View', {
      ...props,
      testID: props?.testID ?? 'accelerated-checkout-buttons',
    });
};

const codegenNativeComponent = requireNativeComponent;

const NativeComponentRegistry = {
  get: (name: string) => requireNativeComponent(name),
};

const StyleSheet = {
  flatten: jest.fn(style => style),
};

const exampleConfig = {
  appearance: {type: 'app', colorScheme: 'automatic'},
  logLevel: 'error',
  preloading: true,
  telemetry: true,
};
const shopifyCheckoutKitEventEmitter = createMockEmitter();

const UIManager = {
  getViewManagerConfig: jest.fn((name: string) => {
    if (name === 'RCTAcceleratedCheckoutButtons') {
      return {
        Constants: {
          checkoutProtocolEventTypes: [
            'ec.complete',
            'ec.error',
            'ec.fulfillment.change',
            'ec.line_items.change',
            'ec.messages.change',
            'ec.start',
            'ec.totals.change',
          ],
        },
      };
    }
    return null;
  }),
};

const ShopifyCheckoutKit = {
  version: '0.7.0',
  getConstants: jest.fn(() => ({
    version: '0.7.0',
    dispatchEventTypes: [
      'start',
      'update',
      'complete',
      'dismiss',
      'fail',
      'linkClick',
      'geolocationRequest',
    ],
  })),
  onDispatch: jest.fn((callback: (envelopeJson: string) => void) =>
    shopifyCheckoutKitEventEmitter.addListener('onDispatch', callback),
  ),
  onPreloadStateChange: jest.fn((callback: (eventJson: string) => void) =>
    shopifyCheckoutKitEventEmitter.addListener(
      'onPreloadStateChange',
      callback,
    ),
  ),
  preload: jest.fn(),
  present: jest.fn(),
  dismiss: jest.fn(),
  clearPreload: jest.fn(),
  getConfig: jest.fn(() => exampleConfig),
  setConfig: jest.fn(() => Promise.resolve(exampleConfig)),
  respondToGeolocationRequest: jest.fn(),
  configureAcceleratedCheckouts: jest.fn(() => true),
  isAcceleratedCheckoutAvailable: jest.fn(() => true),
  isApplePayAvailable: jest.fn(() => true),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};

// CommonJS export for Jest manual mock resolution
module.exports = {
  Platform: {OS: 'ios'},
  PermissionsAndroid: {
    requestMultiple: jest.fn(async () => ({})),
  },
  NativeEventEmitter: jest.fn(() => shopifyCheckoutKitEventEmitter),
  UIManager,
  requireNativeComponent,
  codegenNativeComponent,
  NativeComponentRegistry,
  TurboModuleRegistry: {
    getEnforcing: jest.fn((name: string) => {
      if (name === 'ShopifyCheckoutKit') {
        return ShopifyCheckoutKit;
      }
      return null;
    }),
  },
  NativeModules: {
    ShopifyCheckoutKit: {
      ...ShopifyCheckoutKit,
      eventEmitter: shopifyCheckoutKitEventEmitter,
    },
  },
  StyleSheet,
};
