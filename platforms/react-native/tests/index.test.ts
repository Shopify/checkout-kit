/* eslint-disable no-new */
/* eslint-disable no-console */

import {
  DispatchEventParityError,
  LifecycleEventParseError,
  ShopifyCheckout,
  CheckoutErrorCode,
  CheckoutException,
  AcceleratedCheckoutWallet,
  RenderState,
  LogLevel,
  CheckoutAppearanceType,
  CheckoutColorScheme,
  type Configuration,
  type AcceleratedCheckoutConfiguration,
  type AcceleratedCheckoutCustomer,
} from '../src';
import {__resetDispatchEventParityForTests} from '../internal/core/src/dispatch-events';
import {__resetPreloadForTests} from '../internal/core/src/preload';
import type {ApplePayContactField} from '../internal/core/src/contracts';
import {TurboModuleRegistry, PermissionsAndroid, Platform} from 'react-native';

const NativeModule = TurboModuleRegistry.getEnforcing(
  'ShopifyCheckoutKit',
) as any;

const checkoutUrl = 'https://shopify.com/checkout';
const config: Configuration = {
  appearance: {
    type: CheckoutAppearanceType.app,
    colorScheme: CheckoutColorScheme.automatic,
  },
};

jest.mock('react-native');

global.console = {
  ...global.console,
  error: jest.fn(),
  warn: jest.fn(),
};

beforeEach(() => {
  // Parity verification is memoised per-process; reset it so each test
  // exercises a fresh check against whatever mock constants are in play.
  __resetDispatchEventParityForTests();
  NativeModule.getConstants.mockReturnValue({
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
  });
});

describe('Type contracts', () => {
  it('rejects invalid AcceleratedCheckoutCustomer shapes at compile time', () => {
    const acceptsCustomer = (customer: AcceleratedCheckoutCustomer) => customer;
    const acceptsConfiguration = (configuration: Configuration) =>
      configuration;

    expect(acceptsCustomer({accessToken: 'customer-access-token'})).toEqual({
      accessToken: 'customer-access-token',
    });
    expect(
      acceptsCustomer({email: 'test@example.com', phoneNumber: '+1234567890'}),
    ).toEqual({email: 'test@example.com', phoneNumber: '+1234567890'});

    expect(
      acceptsConfiguration({
        telemetry: false,
      }).telemetry,
    ).toBe(false);

    expect(
      acceptsConfiguration({
        acceleratedCheckouts: {
          storefrontDomain: 'test-shop.myshopify.com',
          storefrontAccessToken: 'shpat_test_token',
          customer: {
            email: 'test@example.com',
            phoneNumber: '+1234567890',
          },
        },
      }).acceleratedCheckouts?.customer,
    ).toEqual({email: 'test@example.com', phoneNumber: '+1234567890'});

    expect(
      acceptsConfiguration({
        acceleratedCheckouts: {
          storefrontDomain: 'test-shop.myshopify.com',
          storefrontAccessToken: 'shpat_test_token',
          customer: {
            accessToken: 'customer-access-token',
          },
        },
      }).acceleratedCheckouts?.customer,
    ).toEqual({accessToken: 'customer-access-token'});

    // @ts-expect-error - accessToken cannot be mixed with contact fields.
    acceptsCustomer({
      accessToken: 'customer-access-token',
      email: 'test@example.com',
      phoneNumber: '+1234567890',
    });
  });
});

describe('Exports', () => {
  describe('AcceleratedCheckoutWallet enum', () => {
    it('exports correct wallet types', () => {
      expect(AcceleratedCheckoutWallet.shopPay).toBe('shopPay');
      expect(AcceleratedCheckoutWallet.applePay).toBe('applePay');
    });
  });

  describe('RenderState enum', () => {
    it('exports correct render states', () => {
      expect(RenderState.Loading).toBe('loading');
      expect(RenderState.Rendered).toBe('rendered');
      expect(RenderState.Error).toBe('error');
    });
  });

  describe('LogLevel enum', () => {
    it('exports correct log levels', () => {
      expect(LogLevel.debug).toBe('debug');
      expect(LogLevel.warn).toBe('warn');
      expect(LogLevel.error).toBe('error');
      expect(LogLevel.none).toBe('none');
    });

    it('exports every level the native SDKs support', () => {
      expect(Object.values(LogLevel)).toStrictEqual([
        'debug',
        'warn',
        'error',
        'none',
      ]);
    });
  });

  describe('CheckoutColorScheme enum', () => {
    it('exports every scheme both native bridges accept', () => {
      expect(Object.values(CheckoutColorScheme)).toStrictEqual([
        'automatic',
        'light',
        'dark',
      ]);
    });
  });

  describe('CheckoutAppearanceType enum', () => {
    it('exports every appearance type both native bridges accept', () => {
      expect(Object.values(CheckoutAppearanceType)).toStrictEqual([
        'app',
        'storefront',
      ]);
    });
  });

  describe('CheckoutErrorCode enum', () => {
    it('exports current native checkout error codes', () => {
      expect(CheckoutErrorCode.customerAccountRequired).toBe(
        'customer_account_required',
      );
      expect(CheckoutErrorCode.networkError).toBe('network_error');
      expect(CheckoutErrorCode.webViewNotSupported).toBe(
        'web_view_not_supported',
      );
      expect(CheckoutErrorCode.webContentProcessTerminated).toBe(
        'web_content_process_terminated',
      );
      expect(CheckoutErrorCode.sdkError).toBe('sdk_error');
    });
  });
});

type Dispatch = (envelopeJson: string) => void;

function lastDispatch(): Dispatch {
  const dispatch = NativeModule.onDispatch.mock.calls[
    NativeModule.onDispatch.mock.calls.length - 1
  ]?.[0] as Dispatch | undefined;
  if (!dispatch) {
    throw new Error(
      'Expected the last present() call to subscribe to dispatch events',
    );
  }
  return dispatch;
}

type PreloadDispatch = (eventJson: string) => void;

function preloadDispatch(): PreloadDispatch {
  const dispatch = NativeModule.onPreloadStateChange.mock.calls[0]?.[0] as
    | PreloadDispatch
    | undefined;
  if (!dispatch) {
    throw new Error('Expected preload() to subscribe to preload state events');
  }
  return dispatch;
}

function preloadRequestId(call = 0): string {
  const requestId = NativeModule.preload.mock.calls[call]?.[1] as
    | string
    | undefined;
  if (!requestId) {
    throw new Error('Expected preload() to receive a request ID');
  }
  return requestId;
}

describe('ShopifyCheckoutKit', () => {
  afterEach(() => {
    // Native dismissal completes any presentation left open by the test.
    for (const [dispatch] of NativeModule.onDispatch.mock.calls)
      dispatch(JSON.stringify({type: 'dismiss'}));
    __resetPreloadForTests();
    NativeModule.setConfig.mockReset().mockImplementation(() =>
      Promise.resolve({
        appearance: {type: 'app', colorScheme: 'automatic'},
        logLevel: 'error',
        preloading: true,
        telemetry: true,
        allowedMessageOrigins: [],
      }),
    );
    jest.clearAllMocks();
  });

  describe('instantiation', () => {
    it('calls `setConfig` with the specified config on instantiation', () => {
      new ShopifyCheckout(config);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(config);
    });

    it('does not call `setConfig` if no config was specified on instantiation', () => {
      new ShopifyCheckout();
      expect(NativeModule.setConfig).not.toHaveBeenCalled();
    });

    it('logs a rejected initial configuration without an unhandled rejection', async () => {
      const error = new Error('native failure');
      NativeModule.setConfig.mockRejectedValueOnce(error);

      new ShopifyCheckout(config);
      // Jest fails the test if a rejection is still unhandled here.
      await new Promise(resolve => setImmediate(resolve));

      expect(console.error).toHaveBeenCalledWith(
        '[ShopifyCheckoutKit] Failed to apply the initial configuration with',
        error,
      );
    });
  });

  describe('setConfig', () => {
    it('calls the `setConfig` on the Native Module', () => {
      const instance = new ShopifyCheckout();
      instance.setConfig(config);
      expect(NativeModule.setConfig).toHaveBeenCalledTimes(1);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(config);
    });

    it('resolves with the configuration native reports for this call', async () => {
      // Native ignored the requested log level and kept its current value.
      NativeModule.setConfig.mockResolvedValueOnce({
        appearance: {type: 'storefront'},
        logLevel: 'warn',
        preloading: true,
        title: 'Checkout',
      });
      const instance = new ShopifyCheckout();

      await expect(
        instance.setConfig({title: 'Checkout', logLevel: 'verbose' as LogLevel}),
      ).resolves.toStrictEqual({
        appearance: {type: CheckoutAppearanceType.storefront},
        logLevel: LogLevel.warn,
        preloading: true,
        title: 'Checkout',
      });
    });

    it('resolves overlapping calls with their own configuration after native applies both', async () => {
      const first = Promise.withResolvers<object>();
      const second = Promise.withResolvers<object>();
      NativeModule.setConfig
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const instance = new ShopifyCheckout();

      const firstResult = instance.setConfig({title: 'First'});
      const secondResult = instance.setConfig({title: 'Second'});
      first.resolve({
        appearance: {type: 'storefront'},
        logLevel: 'error',
        preloading: true,
        title: 'First',
      });
      second.resolve({
        appearance: {type: 'storefront'},
        logLevel: 'error',
        preloading: true,
        title: 'Second',
      });

      await expect(firstResult).resolves.toMatchObject({title: 'First'});
      await expect(secondResult).resolves.toMatchObject({title: 'Second'});
      expect(NativeModule.getConfig).not.toHaveBeenCalled();
    });

    it('passes a native rejection to the caller', async () => {
      const error = new Error('native failure');
      NativeModule.setConfig.mockRejectedValueOnce(error);
      const instance = new ShopifyCheckout();

      await expect(instance.setConfig(config)).rejects.toBe(error);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('calls `setConfig` with logLevel configuration', () => {
      const instance = new ShopifyCheckout();
      const configWithLogLevel: Configuration = {
        logLevel: LogLevel.debug,
      };
      instance.setConfig(configWithLogLevel);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(configWithLogLevel);
    });

    it('calls `setConfig` with preloading configuration', () => {
      const instance = new ShopifyCheckout();
      const configWithPreloading: Configuration = {
        preloading: false,
      };
      instance.setConfig(configWithPreloading);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(configWithPreloading);
    });

    it('calls `setConfig` with title configuration', () => {
      const instance = new ShopifyCheckout();
      const configWithTitle: Configuration = {
        title: 'Custom Checkout',
      };
      instance.setConfig(configWithTitle);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(configWithTitle);
    });

    it('calls `setConfig` with allowedMessageOrigins configuration', () => {
      const instance = new ShopifyCheckout();
      const configWithAllowedOrigins: Configuration = {
        allowedMessageOrigins: ['https://example.com', 'https://*.example.com'],
      };
      instance.setConfig(configWithAllowedOrigins);
      expect(NativeModule.setConfig).toHaveBeenCalledWith(
        configWithAllowedOrigins,
      );
    });

    it('lists iOS `null` colors in `resetColors` because the iOS bridge drops `null`', () => {
      const instance = new ShopifyCheckout();
      instance.setConfig({
        appearance: {
          type: CheckoutAppearanceType.app,
          colorScheme: CheckoutColorScheme.automatic,
          colors: {
            ios: {
              closeIconTintColor: '#333333',
              headerBorderColor: null,
              light: {
                webViewBackgroundColor: '#ffffff',
                closeIconTintColor: null,
              },
              dark: {closeIconTintColor: '#ffffff'},
            },
            android: {
              closeIconTintColor: '#333333',
              light: {closeIconTintColor: null, dragHandleColor: null},
            },
          },
        },
      });

      expect(NativeModule.setConfig).toHaveBeenCalledWith({
        appearance: {
          type: 'app',
          colorScheme: 'automatic',
          colors: {
            ios: {
              closeIconTintColor: '#333333',
              resetColors: ['headerBorderColor'],
              light: {
                webViewBackgroundColor: '#ffffff',
                resetColors: ['closeIconTintColor'],
              },
              dark: {closeIconTintColor: '#ffffff'},
            },
            android: {
              closeIconTintColor: '#333333',
              light: {closeIconTintColor: null, dragHandleColor: null},
            },
          },
        },
      });
    });

    it.each([
      [{title: 1}, '`title` must be a string'],
      [{title: null}, '`title` must be a string'],
      [{preloading: 'false'}, '`preloading` must be a boolean'],
      [{telemetry: null}, '`telemetry` must be a boolean'],
      [{logLevel: 1}, '`logLevel` must be a string'],
      [
        {allowedMessageOrigins: 'https://example.com'},
        '`allowedMessageOrigins` must be an array of strings',
      ],
      [
        {allowedMessageOrigins: ['https://example.com', 1]},
        '`allowedMessageOrigins` must be an array of strings',
      ],
    ])('rejects %j before it reaches native', async (setting, message) => {
      const instance = new ShopifyCheckout();

      await expect(
        instance.setConfig({
          preloading: false,
          ...setting,
        } as unknown as Configuration),
      ).rejects.toMatchObject({
        name: 'TypeError',
        code: 'set_config_failed',
        message,
      });
      expect(NativeModule.setConfig).not.toHaveBeenCalled();
    });

    it.each([
      null,
      'dark',
      {colorScheme: 'dark'},
      {type: 'app', colorScheme: null},
      {type: 'app', colors: 'dark'},
    ])(
      'sends the unreadable appearance %j to native with the other settings, as native keeps or defaults it',
      async appearance => {
        const instance = new ShopifyCheckout();

        await expect(
          instance.setConfig({
            title: 'Checkout',
            appearance,
          } as unknown as Configuration),
        ).resolves.toStrictEqual({
          appearance: {
            type: CheckoutAppearanceType.app,
            colorScheme: CheckoutColorScheme.automatic,
          },
          logLevel: LogLevel.error,
          preloading: true,
          telemetry: true,
          allowedMessageOrigins: [],
        });
        expect(NativeModule.setConfig).toHaveBeenCalledWith({
          title: 'Checkout',
          appearance,
        });
      },
    );

    it('sends `undefined` settings, unknown names and `null` colors, and drops `null` message origins', () => {
      const instance = new ShopifyCheckout();
      instance.setConfig({
        title: undefined,
        logLevel: 'verbose',
        allowedMessageOrigins: ['https://example.com', null],
        appearance: {type: 'app', colorScheme: 'sepia', colors: null},
      } as unknown as Configuration);

      expect(NativeModule.setConfig).toHaveBeenCalledWith({
        logLevel: 'verbose',
        allowedMessageOrigins: ['https://example.com'],
        appearance: {type: 'app', colorScheme: 'sepia', colors: null},
      });
    });
  });

  describe('preload', () => {
    it('calls `preload` with a checkout URL', () => {
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl);

      expect(NativeModule.preload).toHaveBeenCalledTimes(1);
      expect(NativeModule.preload).toHaveBeenCalledWith(
        checkoutUrl,
        expect.any(String),
      );
      expect(subscription.state).toEqual({type: 'idle'});
    });

    it('delivers native preload state changes and updates the state snapshot', () => {
      const onStateChange = jest.fn();
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl, {onStateChange});
      const requestId = preloadRequestId();

      preloadDispatch()(JSON.stringify({requestId, type: 'loading'}));
      preloadDispatch()(JSON.stringify({requestId, type: 'ready'}));

      expect(onStateChange).toHaveBeenNthCalledWith(1, {type: 'loading'});
      expect(onStateChange).toHaveBeenNthCalledWith(2, {type: 'ready'});
      expect(subscription.state).toEqual({type: 'ready'});
    });

    it('preserves native idle reasons', () => {
      const onStateChange = jest.fn();
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl, {onStateChange});

      preloadDispatch()(
        JSON.stringify({
          requestId: preloadRequestId(),
          type: 'idle',
          reason: 'invalidated',
        }),
      );

      expect(onStateChange).toHaveBeenCalledWith({
        type: 'idle',
        reason: 'invalidated',
      });
      expect(subscription.state).toEqual({
        type: 'idle',
        reason: 'invalidated',
      });
    });

    it('normalizes preload failures with HTTP status codes', () => {
      const onStateChange = jest.fn();
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl, {onStateChange});

      preloadDispatch()(
        JSON.stringify({
          requestId: preloadRequestId(),
          type: 'failed',
          reason: 'httpError',
          statusCode: 503,
        }),
      );

      expect(onStateChange).toHaveBeenCalledWith({
        type: 'failed',
        reason: 'httpError',
        statusCode: 503,
      });
      expect(subscription.state).toEqual({
        type: 'failed',
        reason: 'httpError',
        statusCode: 503,
      });
    });

    it('normalizes unavailable web content preload failures', () => {
      const onStateChange = jest.fn();
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl, {onStateChange});

      preloadDispatch()(
        JSON.stringify({
          requestId: preloadRequestId(),
          type: 'failed',
          reason: 'webContentUnavailable',
        }),
      );

      expect(onStateChange).toHaveBeenCalledWith({
        type: 'failed',
        reason: 'webContentUnavailable',
      });
      expect(subscription.state).toEqual({
        type: 'failed',
        reason: 'webContentUnavailable',
      });
    });

    it('uses one native event subscription across repeated preload calls', () => {
      const firstOnStateChange = jest.fn();
      const secondOnStateChange = jest.fn();
      const instance = new ShopifyCheckout();

      instance.preload(checkoutUrl, {onStateChange: firstOnStateChange});
      const firstRequestId = preloadRequestId(0);
      instance.preload(checkoutUrl, {onStateChange: secondOnStateChange});
      const secondRequestId = preloadRequestId(1);

      preloadDispatch()(
        JSON.stringify({requestId: firstRequestId, type: 'ready'}),
      );
      preloadDispatch()(
        JSON.stringify({requestId: secondRequestId, type: 'ready'}),
      );

      expect(NativeModule.onPreloadStateChange).toHaveBeenCalledTimes(1);
      expect(firstOnStateChange).not.toHaveBeenCalled();
      expect(secondOnStateChange).toHaveBeenCalledWith({type: 'ready'});
    });

    it('ignores a late failure from the previous cart while its replacement loads', () => {
      const instance = new ShopifyCheckout();
      instance.preload(checkoutUrl + '?cart=first');
      const onStateChange = jest.fn();
      const replacement = instance.preload(checkoutUrl + '?cart=second', {
        onStateChange,
      });
      const dispatch = preloadDispatch();
      const requestId = preloadRequestId(1);
      dispatch(JSON.stringify({requestId, type: 'loading'}));
      dispatch(
        JSON.stringify({
          requestId: preloadRequestId(0),
          type: 'failed',
          reason: 'httpError',
          statusCode: 404,
        }),
      );
      dispatch(JSON.stringify({requestId, type: 'ready'}));

      expect(onStateChange).toHaveBeenCalledTimes(2);
      expect(onStateChange).toHaveBeenNthCalledWith(1, {type: 'loading'});
      expect(onStateChange).toHaveBeenNthCalledWith(2, {type: 'ready'});
      expect(replacement.state).toEqual({type: 'ready'});
    });

    it('stops delivering state changes after remove', () => {
      const onStateChange = jest.fn();
      const instance = new ShopifyCheckout();
      const subscription = instance.preload(checkoutUrl, {onStateChange});
      const requestId = preloadRequestId();

      subscription.remove();
      preloadDispatch()(JSON.stringify({requestId, type: 'ready'}));

      expect(onStateChange).not.toHaveBeenCalled();
      expect(subscription.state).toEqual({type: 'idle'});
    });
  });

  describe('clearPreload', () => {
    it('calls `clearPreload` on the Native Module', () => {
      const instance = new ShopifyCheckout();
      instance.clearPreload();

      expect(NativeModule.clearPreload).toHaveBeenCalledTimes(1);
    });
  });

  describe('present', () => {
    const checkout = {
      id: 'checkout-1',
      currency: 'USD',
      status: 'incomplete',
      line_items: [],
      links: [],
      totals: [],
    };

    it.each(['default', 'handled', 'cancel'] as const)(
      'passes the %s link policy to native',
      linkAction => {
        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl, {linkAction});
        expect(NativeModule.present).toHaveBeenCalledWith(
          checkoutUrl,
          linkAction,
          expect.any(Function),
        );
      },
    );

    it('presents checkout without a session ID', () => {
      new ShopifyCheckout().present(checkoutUrl);
      expect(NativeModule.present).toHaveBeenCalledWith(checkoutUrl, 'default', expect.any(Function));
    });

    it('keeps a reentrant presentation subscribed when the first present throws', () => {
      const firstSubscription = {remove: jest.fn()};
      const secondSubscription = {remove: jest.fn()};
      NativeModule.onDispatch
        .mockReturnValueOnce(firstSubscription)
        .mockReturnValueOnce(secondSubscription);
      NativeModule.present.mockImplementationOnce(() => {
        lastDispatch()(JSON.stringify({type: 'dismiss'}));
      });
      const instance = new ShopifyCheckout();
      const secondDismiss = jest.fn();
      expect(() =>
        instance.present(checkoutUrl, {
          onDismiss: () => {
            instance.present(checkoutUrl, {onDismiss: secondDismiss});
            throw new Error('consumer error');
          },
        }),
      ).toThrow('consumer error');
      expect(firstSubscription.remove).toHaveBeenCalledTimes(1);
      expect(secondSubscription.remove).not.toHaveBeenCalled();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(secondDismiss).toHaveBeenCalledTimes(1);
    });

    it('silently releases an attempt ignored by native and allows a later attempt', () => {
      const remove = jest.fn();
      NativeModule.onDispatch.mockReturnValueOnce({remove});
      const instance = new ShopifyCheckout();
      const onDismiss = jest.fn();
      const onFail = jest.fn();
      const onPresentationRejected = jest.fn();
      instance.present(checkoutUrl, {
        onDismiss,
        onFail,
        onPresentationRejected,
      });
      const rejectedDispatch = lastDispatch();
      NativeModule.present.mock.calls[0][2](false);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(onPresentationRejected).toHaveBeenCalledTimes(1);
      expect(onDismiss).not.toHaveBeenCalled();
      expect(onFail).not.toHaveBeenCalled();

      instance.present(checkoutUrl, {onDismiss});
      expect(NativeModule.present).toHaveBeenCalledTimes(2);
      NativeModule.present.mock.calls[1][2](true);
      rejectedDispatch(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).not.toHaveBeenCalled();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('does not release a newer session when an old result arrives late', () => {
      const instance = new ShopifyCheckout();
      instance.present(checkoutUrl);
      const firstResult = NativeModule.present.mock.calls[0][2];
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      const onDismiss = jest.fn();
      instance.present(checkoutUrl, {onDismiss});
      firstResult(false);
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('delivers snapshots and keeps completion separate from dismissal', () => {
      const remove = jest.fn();
      NativeModule.onDispatch.mockReturnValueOnce({remove});
      const callbacks = {
        onStart: jest.fn(),
        onUpdate: jest.fn(),
        onComplete: jest.fn(),
        onDismiss: jest.fn(),
      };
      new ShopifyCheckout().present(checkoutUrl, callbacks);
      const dispatch = lastDispatch();
      for (const type of ['start', 'update', 'complete'])
        dispatch(JSON.stringify({type, payload: {checkout}}));
      for (const handler of [
        callbacks.onStart,
        callbacks.onUpdate,
        callbacks.onComplete,
      ]) {
        expect(handler).toHaveBeenCalledWith({
          checkout: {...checkout, lineItems: [], line_items: undefined},
        });
      }
      expect(remove).not.toHaveBeenCalled();
      expect(callbacks.onDismiss).not.toHaveBeenCalled();
      dispatch(JSON.stringify({type: 'dismiss'}));
      expect(callbacks.onDismiss).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
      dispatch(JSON.stringify({type: 'dismiss'}));
      expect(callbacks.onDismiss).toHaveBeenCalledTimes(1);
    });

    it('delivers failure as an error event and ends the session at dismissal', () => {
      const remove = jest.fn();
      NativeModule.onDispatch.mockReturnValueOnce({remove});
      const onFail = jest.fn();
      const onDismiss = jest.fn();
      new ShopifyCheckout().present(checkoutUrl, {onFail, onDismiss});
      lastDispatch()(
        JSON.stringify({
          type: 'fail',
          payload: {
            error: {
              code: 'http_error',
              message: 'Unavailable',
              statusCode: 503,
            },
          },
        }),
      );
      const {error} = onFail.mock.calls[0][0];
      expect(error).toBeInstanceOf(CheckoutException);
      expect(error.code).toBe(CheckoutErrorCode.httpError);
      expect(error.statusCode).toBe(503);
      expect(remove).not.toHaveBeenCalled();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(onFail.mock.invocationCallOrder[0]).toBeLessThan(
        onDismiss.mock.invocationCallOrder[0]!,
      );
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])(
      'ignores duplicate presentations across instances: %s',
      anotherInstance => {
        const first = new ShopifyCheckout();
        const second = anotherInstance ? new ShopifyCheckout() : first;
        const onDismiss = jest.fn();
        const replacementDismiss = jest.fn();
        const onPresentationRejected = jest.fn();
        first.present(checkoutUrl, {onDismiss, linkAction: 'handled'});
        second.present('https://example.test/other', {
          onDismiss: replacementDismiss,
          onPresentationRejected,
          linkAction: 'cancel',
        });
        expect(onPresentationRejected).toHaveBeenCalledTimes(1);
        expect(NativeModule.present).toHaveBeenCalledTimes(1);
        expect(NativeModule.present).toHaveBeenCalledWith(
          checkoutUrl, 'handled', expect.any(Function),
        );
        expect(NativeModule.onDispatch).toHaveBeenCalledTimes(1);
        lastDispatch()(JSON.stringify({type: 'dismiss'}));
        expect(onDismiss).toHaveBeenCalledTimes(1);
        expect(replacementDismiss).not.toHaveBeenCalled();
      },
    );

    it('delivers a link notification', () => {
      const onLinkClick = jest.fn();
      new ShopifyCheckout().present(checkoutUrl, {
        linkAction: 'handled',
        onLinkClick,
      });
      lastDispatch()(
        JSON.stringify({
          type: 'linkClick',
          payload: {url: 'https://example.test/policy'},
        }),
      );
      expect(onLinkClick).toHaveBeenCalledWith({
        url: 'https://example.test/policy',
      });
    });

    it('can present the same URL after a failed preload', () => {
      const instance = new ShopifyCheckout();
      const preload = instance.preload(checkoutUrl);
      const requestId = preloadRequestId();
      const failure = {type: 'failed', reason: 'httpError', statusCode: 404};
      preloadDispatch()(JSON.stringify({requestId, ...failure}));

      const onStart = jest.fn();
      instance.present(checkoutUrl, {onStart});
      preloadDispatch()(JSON.stringify({requestId, type: 'ready'}));
      lastDispatch()(JSON.stringify({type: 'start', payload: {checkout}}));

      expect(preload.state).toEqual(failure);
      expect(NativeModule.present).toHaveBeenCalledWith(
        checkoutUrl,
        'default',
        expect.any(Function),
      );
      expect(onStart).toHaveBeenCalledTimes(1);
    });

    it.each(['complete', 'fail'])(
      'delivers %s once to the reopened checkout even with queued events from the first',
      type => {
        const instance = new ShopifyCheckout();
        const onComplete = jest.fn();
        const onFail = jest.fn();
        const onDismiss = jest.fn();
        const callbacks = {onComplete, onFail, onDismiss};
        instance.present(checkoutUrl, callbacks);
        const closed = lastDispatch();
        closed(JSON.stringify({type: 'dismiss'}));

        instance.present(checkoutUrl, callbacks);
        const reopened = lastDispatch();
        const payload =
          type === 'complete'
            ? {checkout}
            : {error: {code: 'invalid_cart', message: 'Invalid cart'}};
        const event = JSON.stringify({type, payload});
        closed(event);
        expect(onComplete).not.toHaveBeenCalled();
        expect(onFail).not.toHaveBeenCalled();

        reopened(event);
        reopened(JSON.stringify({type: 'dismiss'}));
        expect(onComplete).toHaveBeenCalledTimes(type === 'complete' ? 1 : 0);
        expect(onFail).toHaveBeenCalledTimes(type === 'fail' ? 1 : 0);
        expect(onDismiss).toHaveBeenCalledTimes(2);
      },
    );

    it('ignores queued events from a finished presentation after reopening', () => {
      const instance = new ShopifyCheckout();
      instance.present(checkoutUrl);
      const oldDispatch = lastDispatch();
      oldDispatch(JSON.stringify({type: 'dismiss'}));
      const onDismiss = jest.fn();
      instance.present(checkoutUrl, {onDismiss});
      oldDispatch(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).not.toHaveBeenCalled();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('keeps session ownership after teardown until native dismissal', () => {
      const first = new ShopifyCheckout();
      const second = new ShopifyCheckout();
      const onDismiss = jest.fn();
      const onUpdate = jest.fn();
      first.present(checkoutUrl, {onDismiss, onUpdate});
      first.teardown();
      second.present(checkoutUrl);
      expect(NativeModule.present).toHaveBeenCalledTimes(1);
      lastDispatch()(JSON.stringify({type: 'update', payload: {checkout}}));
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).not.toHaveBeenCalled();
      expect(onUpdate).not.toHaveBeenCalled();
      second.present(checkoutUrl, {onDismiss});
      first.teardown();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('keeps an accepted presentation from the dismiss callback subscribed', () => {
      const instance = new ShopifyCheckout();
      const nextRemove = jest.fn();
      NativeModule.onDispatch
        .mockReturnValueOnce({remove: jest.fn()})
        .mockReturnValueOnce({remove: nextRemove});
      const nextDismiss = jest.fn();
      instance.present(checkoutUrl, {
        onDismiss: () => instance.present(checkoutUrl, {onDismiss: nextDismiss}),
      });
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(NativeModule.present).toHaveBeenCalledTimes(2);
      expect(nextRemove).not.toHaveBeenCalled();
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(nextDismiss).toHaveBeenCalledTimes(1);
    });

    it('ignores presenting from the fail callback while checkout closes', () => {
      const instance = new ShopifyCheckout();
      const nextDismiss = jest.fn();
      const onDismiss = jest.fn();
      instance.present(checkoutUrl, {
        onDismiss,
        onFail: () => instance.present(checkoutUrl, {onDismiss: nextDismiss}),
      });
      lastDispatch()(
        JSON.stringify({
          type: 'fail',
          payload: {error: {code: 'sdk_error', message: 'Failed'}},
        }),
      );
      expect(NativeModule.present).toHaveBeenCalledTimes(1);
      lastDispatch()(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(nextDismiss).not.toHaveBeenCalled();
    });

    it('releases callbacks even if consumer code throws', () => {
      const remove = jest.fn();
      NativeModule.onDispatch.mockReturnValueOnce({remove});
      new ShopifyCheckout().present(checkoutUrl, {
        onDismiss: () => {
          throw new Error('consumer');
        },
      });
      expect(() => lastDispatch()(JSON.stringify({type: 'dismiss'}))).toThrow(
        'consumer',
      );
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('fires no callbacks after programmatic dismissal and then allows presenting', () => {
      const instance = new ShopifyCheckout();
      const onDismiss = jest.fn();
      const onFail = jest.fn();
      instance.present(checkoutUrl, {onDismiss, onFail});
      const dispatch = lastDispatch();
      instance.dismiss();
      dispatch(
        JSON.stringify({
          type: 'fail',
          payload: {error: {code: 'sdk_error', message: 'Failed'}},
        }),
      );
      dispatch(JSON.stringify({type: 'dismiss'}));
      expect(onFail).not.toHaveBeenCalled();
      expect(onDismiss).not.toHaveBeenCalled();
      instance.present(checkoutUrl, {onDismiss});
      expect(NativeModule.present).toHaveBeenCalledTimes(2);
    });

    it('stops callbacks on teardown', () => {
      const instance = new ShopifyCheckout();
      const onDismiss = jest.fn();
      instance.present(checkoutUrl, {onDismiss});
      const dispatch = lastDispatch();
      instance.teardown();
      dispatch(JSON.stringify({type: 'dismiss'}));
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it.each([
      'not-json',
      '{}',
      JSON.stringify({type: 'start', payload: {checkout: {}}}),
      JSON.stringify({type: 'fail', payload: {}}),
    ])('logs malformed events without exposing their contents', json => {
      new ShopifyCheckout().present(checkoutUrl);
      lastDispatch()(json);
      expect(console.error).toHaveBeenCalledWith(
        expect.any(LifecycleEventParseError),
      );
    });

    it('rejects incompatible native lifecycle event sets', () => {
      NativeModule.getConstants.mockReturnValue({
        version: 'old',
        dispatchEventTypes: ['close', 'fail'],
      });
      expect(() => new ShopifyCheckout()).toThrow(DispatchEventParityError);
    });
  });

  describe('dismiss', () => {
    it('calls `dismiss`', () => {
      const instance = new ShopifyCheckout();
      instance.dismiss();
      expect(NativeModule.dismiss).toHaveBeenCalledTimes(1);
    });
  });

  describe('getConfig', () => {
    it('returns the parsed config from the Native Module', () => {
      const instance = new ShopifyCheckout();
      expect(instance.getConfig()).toStrictEqual({
        appearance: {
          type: CheckoutAppearanceType.app,
          colorScheme: CheckoutColorScheme.automatic,
        },
        logLevel: LogLevel.error,
        preloading: true,
        telemetry: true,
      });
      expect(NativeModule.getConfig).toHaveBeenCalledTimes(1);
    });

    it('reports the native log level rather than a local default', () => {
      NativeModule.getConfig.mockReturnValueOnce({
        appearance: {type: 'storefront'},
        logLevel: 'warn',
        preloading: true,
      });

      const instance = new ShopifyCheckout();

      expect(instance.getConfig().logLevel).toBe(LogLevel.warn);
    });

    it('reports a storefront appearance without a color scheme', () => {
      NativeModule.getConfig.mockReturnValueOnce({
        appearance: {type: 'storefront'},
        logLevel: 'error',
        preloading: true,
      });

      const instance = new ShopifyCheckout();

      expect(instance.getConfig().appearance).toStrictEqual({
        type: CheckoutAppearanceType.storefront,
      });
    });

    it('passes an unrecognised native value through untouched', () => {
      NativeModule.getConfig.mockReturnValueOnce({
        appearance: {type: 'app', colorScheme: 'sepia'},
        logLevel: 'trace',
        preloading: true,
      });

      const instance = new ShopifyCheckout();
      const result = instance.getConfig();

      expect(result.logLevel).toBe('trace');
      expect(result.appearance).toStrictEqual({
        type: CheckoutAppearanceType.app,
        colorScheme: 'sepia',
      });
    });

    it('returns configured allowed message origins', () => {
      NativeModule.getConfig.mockReturnValueOnce({
        appearance: {type: 'app', colorScheme: 'automatic'},
        logLevel: 'error',
        preloading: true,
        allowedMessageOrigins: ['https://example.com'],
      });

      const instance = new ShopifyCheckout();

      expect(instance.getConfig()).toStrictEqual({
        appearance: {
          type: CheckoutAppearanceType.app,
          colorScheme: CheckoutColorScheme.automatic,
        },
        logLevel: LogLevel.error,
        preloading: true,
        allowedMessageOrigins: ['https://example.com'],
      });
    });
  });

  describe('Geolocation', () => {
    const geolocationEnvelope = JSON.stringify({
      type: 'geolocationRequest',
      payload: {origin: 'https://shopify.com'},
    });

    async function flush() {
      await new Promise<void>(resolve => setTimeout(resolve));
    }

    describe('Android', () => {
      const originalPlatform = Platform.OS;

      beforeEach(() => {
        Platform.OS = 'android';
      });

      afterAll(() => {
        Platform.OS = originalPlatform;
      });

      it('subscribes to dispatch events when the default handler is enabled, even without callbacks', () => {
        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl);
        expect(NativeModule.present).toHaveBeenCalledWith(checkoutUrl, 'default', expect.any(Function));
        expect(NativeModule.onDispatch).toHaveBeenCalledWith(
          expect.any(Function),
        );
      });

      it('can present when callbacks and default geolocation are disabled', () => {
        const instance = new ShopifyCheckout(undefined, {
          handleGeolocationRequests: false,
        });
        instance.present(checkoutUrl);
        expect(NativeModule.present).toHaveBeenCalledWith(checkoutUrl, 'default', expect.any(Function));
      });

      it('handles geolocation permission grant correctly', async () => {
        const mockPermissions = {
          'android.permission.ACCESS_COARSE_LOCATION': 'granted',
          'android.permission.ACCESS_FINE_LOCATION': 'denied',
        };

        (
          PermissionsAndroid.requestMultiple as unknown as {
            mockResolvedValue: (v: any) => void;
          }
        ).mockResolvedValue(mockPermissions);

        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl);
        lastDispatch()(geolocationEnvelope);
        await flush();

        expect(PermissionsAndroid.requestMultiple).toHaveBeenCalledWith([
          'android.permission.ACCESS_COARSE_LOCATION',
          'android.permission.ACCESS_FINE_LOCATION',
        ]);
        expect(NativeModule.respondToGeolocationRequest).toHaveBeenCalledWith(
          true,
        );
      });

      it('handles geolocation permission denial correctly', async () => {
        const mockPermissions = {
          'android.permission.ACCESS_COARSE_LOCATION': 'denied',
          'android.permission.ACCESS_FINE_LOCATION': 'denied',
        };

        (
          PermissionsAndroid.requestMultiple as unknown as {
            mockResolvedValue: (v: any) => void;
          }
        ).mockResolvedValue(mockPermissions);

        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl);
        lastDispatch()(geolocationEnvelope);
        await flush();

        expect(PermissionsAndroid.requestMultiple).toHaveBeenCalledWith([
          'android.permission.ACCESS_COARSE_LOCATION',
          'android.permission.ACCESS_FINE_LOCATION',
        ]);
        expect(NativeModule.respondToGeolocationRequest).toHaveBeenCalledWith(
          false,
        );
      });

      it('prefers a per-call `onGeolocationRequest` handler over the default handler', async () => {
        const instance = new ShopifyCheckout();
        const onGeolocationRequest = jest.fn();
        instance.present(checkoutUrl, {onGeolocationRequest});
        lastDispatch()(geolocationEnvelope);
        await flush();

        expect(onGeolocationRequest).toHaveBeenCalledWith({
          origin: 'https://shopify.com',
          respond: expect.any(Function),
        });
        expect(PermissionsAndroid.requestMultiple).not.toHaveBeenCalled();
        expect(NativeModule.respondToGeolocationRequest).not.toHaveBeenCalled();
      });

      it('responds to the pending native geolocation request from the event', () => {
        const instance = new ShopifyCheckout();
        const onGeolocationRequest = jest.fn();
        instance.present(checkoutUrl, {onGeolocationRequest});
        lastDispatch()(geolocationEnvelope);

        const event = onGeolocationRequest.mock.calls[0][0];
        event.respond(true);

        expect(NativeModule.respondToGeolocationRequest).toHaveBeenCalledWith(
          true,
        );
      });

      it.each(['dismiss', 'fail', 'teardown', 'programmatic'])(
        'ignores a permission result after %s',
        async close => {
          let resolve!: (permissions: Record<string, string>) => void;
          (PermissionsAndroid.requestMultiple as jest.Mock).mockReturnValueOnce(
            new Promise(result => {
              resolve = result;
            }),
          );
          const instance = new ShopifyCheckout();
          instance.present(checkoutUrl);
          lastDispatch()(geolocationEnvelope);
          if (close === 'teardown') instance.teardown();
          else if (close === 'programmatic') instance.dismiss();
          else
            lastDispatch()(
              JSON.stringify({
                type: close,
                payload: {error: {code: 'sdk_error', message: 'closed'}},
              }),
            );
          if (close === 'dismiss') instance.present(checkoutUrl);
          NativeModule.respondToGeolocationRequest.mockClear();
          resolve({'android.permission.ACCESS_FINE_LOCATION': 'granted'});
          await flush();
          expect(
            NativeModule.respondToGeolocationRequest,
          ).not.toHaveBeenCalled();
        },
      );

      it.each(['dismiss', 'fail', 'teardown', 'programmatic'])(
        'invalidates a saved response after %s',
        close => {
          const instance = new ShopifyCheckout();
          const onGeolocationRequest = jest.fn();
          instance.present(checkoutUrl, {onGeolocationRequest});
          lastDispatch()(geolocationEnvelope);
          const {respond} = onGeolocationRequest.mock.calls[0][0];
          if (close === 'teardown') instance.teardown();
          else if (close === 'programmatic') instance.dismiss();
          else
            lastDispatch()(
              JSON.stringify({
                type: close,
                payload: {error: {code: 'sdk_error', message: 'closed'}},
              }),
            );
          if (close === 'dismiss') instance.present(checkoutUrl);
          NativeModule.respondToGeolocationRequest.mockClear();
          respond(true);
          expect(
            NativeModule.respondToGeolocationRequest,
          ).not.toHaveBeenCalled();
        },
      );

      it('ignores a permission rejection while programmatic dismissal is pending', async () => {
        let reject!: (error: Error) => void;
        (PermissionsAndroid.requestMultiple as jest.Mock).mockReturnValueOnce(
          new Promise((_, fail) => {
            reject = fail;
          }),
        );
        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl);
        lastDispatch()(geolocationEnvelope);
        instance.dismiss();
        NativeModule.respondToGeolocationRequest.mockClear();
        reject(new Error('Permission activity closed'));
        await flush();
        expect(NativeModule.respondToGeolocationRequest).not.toHaveBeenCalled();
      });

      it('does not run the default handler when the feature is disabled', async () => {
        const instance = new ShopifyCheckout(undefined, {
          handleGeolocationRequests: false,
        });
        instance.present(checkoutUrl, {onDismiss: jest.fn()});
        lastDispatch()(geolocationEnvelope);
        await flush();

        expect(PermissionsAndroid.requestMultiple).not.toHaveBeenCalled();
        expect(NativeModule.respondToGeolocationRequest).not.toHaveBeenCalled();
      });
    });

    describe('iOS', () => {
      const originalPlatform = Platform.OS;

      beforeEach(() => {
        Platform.OS = 'ios';
      });

      afterAll(() => {
        Platform.OS = originalPlatform;
      });

      it('presents with the default link policy on iOS', () => {
        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl);
        expect(NativeModule.present).toHaveBeenCalledWith(checkoutUrl, 'default', expect.any(Function));
      });

      it('does not run the default geolocation handler on iOS even if dispatcher fires', async () => {
        const instance = new ShopifyCheckout();
        instance.present(checkoutUrl, {onDismiss: jest.fn()});
        lastDispatch()(geolocationEnvelope);
        await flush();

        expect(PermissionsAndroid.requestMultiple).not.toHaveBeenCalled();
        expect(NativeModule.respondToGeolocationRequest).not.toHaveBeenCalled();
      });

      it('tears down gracefully', () => {
        const sheet = new ShopifyCheckout();

        expect(() => sheet.teardown()).not.toThrow();
      });
    });
  });

  describe('Feature Management', () => {
    it('returns true for undefined features (feature fallback)', () => {
      // Create instance without any features to test fallback
      const instance = new ShopifyCheckout(undefined, {});

      // Access private method via type assertion to test featureEnabled
      const featureEnabled = (instance as any).featureEnabled(
        'handleGeolocationRequests',
      );
      expect(featureEnabled).toBe(true);
    });

    it('returns false when feature is explicitly disabled', () => {
      // Create instance with feature explicitly disabled
      const instance = new ShopifyCheckout(undefined, {
        handleGeolocationRequests: false,
      });

      // Access private method via type assertion to test featureEnabled
      const featureEnabled = (instance as any).featureEnabled(
        'handleGeolocationRequests',
      );
      expect(featureEnabled).toBe(false);
    });

    it('returns true when feature is explicitly enabled', () => {
      // Create instance with feature explicitly enabled
      const instance = new ShopifyCheckout(undefined, {
        handleGeolocationRequests: true,
      });

      // Access private method via type assertion to test featureEnabled
      const featureEnabled = (instance as any).featureEnabled(
        'handleGeolocationRequests',
      );
      expect(featureEnabled).toBe(true);
    });
  });

  describe('LifecycleEventParseError', () => {
    it('creates error without Error.captureStackTrace', () => {
      const originalCaptureStackTrace = Error.captureStackTrace;
      delete (Error as any).captureStackTrace;

      const error = new LifecycleEventParseError('test message');
      expect(error.name).toBe('LifecycleEventParseError');
      expect(error.message).toBe('test message');

      // Restore
      if (originalCaptureStackTrace) {
        Error.captureStackTrace = originalCaptureStackTrace;
      }
    });

    it('creates error with Error.captureStackTrace', () => {
      const mockCaptureStackTrace = jest.fn();
      Error.captureStackTrace = mockCaptureStackTrace;

      const error = new LifecycleEventParseError('test message');
      expect(error.name).toBe('LifecycleEventParseError');
      expect(mockCaptureStackTrace).toHaveBeenCalledWith(
        error,
        LifecycleEventParseError,
      );
    });
  });

  describe('Accelerated Checkout', () => {
    const acceleratedConfig: AcceleratedCheckoutConfiguration = {
      storefrontDomain: 'test-shop.myshopify.com',
      storefrontAccessToken: 'shpat_test_token',
      customer: {
        email: 'test@example.com',
        phoneNumber: '+1234567890',
      },
      wallets: {
        applePay: {
          contactFields: ['email', 'phone'] as ApplePayContactField[],
          merchantIdentifier: 'merchant.com.test',
        },
      },
    };

    beforeEach(() => {
      Platform.OS = 'ios';
      Object.defineProperty(Platform, 'Version', {
        configurable: true,
        value: '17.0',
      });
      NativeModule.configureAcceleratedCheckouts.mockReset();
      NativeModule.isAcceleratedCheckoutAvailable.mockReset();
    });

    describe('setConfig with acceleratedCheckouts', () => {
      it('configures accelerated checkouts after native applies the configuration', async () => {
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);
        const native = Promise.withResolvers<object>();
        NativeModule.setConfig.mockReturnValueOnce(native.promise);
        const instance = new ShopifyCheckout();

        const result = instance.setConfig({
          acceleratedCheckouts: acceleratedConfig,
        });

        expect(NativeModule.configureAcceleratedCheckouts).not.toHaveBeenCalled();
        expect(instance.acceleratedCheckoutsReady).toBe(false);
        native.resolve({
          appearance: {type: 'storefront'},
          logLevel: 'error',
          preloading: true,
          telemetry: true,
          title: 'Checkout',
          allowedMessageOrigins: [],
        });
        await result;
        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledTimes(1);
        expect(instance.acceleratedCheckoutsReady).toBe(true);
      });

      it('leaves accelerated checkouts unchanged when a setting has the wrong type', async () => {
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);
        const instance = new ShopifyCheckout();

        await expect(
          instance.setConfig({
            acceleratedCheckouts: acceleratedConfig,
            allowedMessageOrigins: [1 as unknown as string],
          }),
        ).rejects.toMatchObject({
          name: 'TypeError',
          code: 'set_config_failed',
          message: '`allowedMessageOrigins` must be an array of strings',
        });

        expect(NativeModule.configureAcceleratedCheckouts).not.toHaveBeenCalled();
        expect(instance.acceleratedCheckoutsReady).toBe(false);
      });

      it('leaves accelerated checkouts unchanged when native rejects the configuration', async () => {
        const error = Object.assign(new Error('unreadable'), {
          code: 'set_config_failed',
        });
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);
        NativeModule.setConfig.mockRejectedValueOnce(error);
        const instance = new ShopifyCheckout();

        await expect(
          instance.setConfig({acceleratedCheckouts: acceleratedConfig}),
        ).rejects.toBe(error);

        expect(NativeModule.configureAcceleratedCheckouts).not.toHaveBeenCalled();
        expect(instance.acceleratedCheckoutsReady).toBe(false);
      });
    });

    describe('configureAcceleratedCheckouts', () => {
      it('calls native configureAcceleratedCheckouts with contact customer fields on iOS', async () => {
        const instance = new ShopifyCheckout();
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);

        const result =
          instance.configureAcceleratedCheckouts(acceleratedConfig);

        expect(result).toBe(true);
        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledWith(
          'test-shop.myshopify.com',
          'shpat_test_token',
          'test@example.com',
          '+1234567890',
          null,
          'merchant.com.test',
          ['email', 'phone'],
          [],
        );
      });

      it('calls native configureAcceleratedCheckouts with authenticated customer access token on iOS', async () => {
        const instance = new ShopifyCheckout();
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);

        const result = instance.configureAcceleratedCheckouts({
          ...acceleratedConfig,
          customer: {
            accessToken: 'customer-access-token',
          },
        });

        expect(result).toBe(true);
        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledWith(
          'test-shop.myshopify.com',
          'shpat_test_token',
          null,
          null,
          'customer-access-token',
          'merchant.com.test',
          ['email', 'phone'],
          [],
        );
      });

      it('calls native configureAcceleratedCheckouts with null customer data when not provided', async () => {
        const instance = new ShopifyCheckout();
        const minimalConfig = {
          storefrontDomain: 'test-shop.myshopify.com',
          storefrontAccessToken: 'shpat_test_token',
        };
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);

        instance.configureAcceleratedCheckouts(minimalConfig);

        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledWith(
          'test-shop.myshopify.com',
          'shpat_test_token',
          null,
          null,
          null,
          null,
          [],
          [],
        );
      });

      it('returns false on Android', async () => {
        Platform.OS = 'android';
        const instance = new ShopifyCheckout();

        const result =
          instance.configureAcceleratedCheckouts(acceleratedConfig);

        expect(result).toBe(false);
        expect(
          NativeModule.configureAcceleratedCheckouts,
        ).not.toHaveBeenCalled();
      });

      it('validates required storefrontDomain', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig = {
          ...acceleratedConfig,
          storefrontDomain: '',
        };
        const expectedError = new Error('`storefrontDomain` is required');

        expect(instance.configureAcceleratedCheckouts(invalidConfig)).toBe(
          false,
        );
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('validates required storefrontAccessToken', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig = {
          ...acceleratedConfig,
          storefrontAccessToken: '',
        };

        const expectedError = new Error('`storefrontAccessToken` is required');

        expect(instance.configureAcceleratedCheckouts(invalidConfig)).toBe(
          false,
        );
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('validates mixed customer access token and contact fields', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig: AcceleratedCheckoutConfiguration = {
          ...acceleratedConfig,
          customer: {
            email: 'test@example.com',
            phoneNumber: '+1234567890',
            // @ts-expect-error - accessToken cannot be mixed with contact fields.
            accessToken: 'customer-access-token',
          },
        };

        const expectedError = new Error(
          '`customer` must contain either `accessToken` or both `email` and `phoneNumber`, but not both',
        );

        expect(instance.configureAcceleratedCheckouts(invalidConfig)).toBe(
          false,
        );
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('validates mixed customer fields by property presence', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig: AcceleratedCheckoutConfiguration = {
          ...acceleratedConfig,
          customer: {
            accessToken: '',
            // @ts-expect-error - accessToken cannot be mixed with contact fields.
            email: '',
            // @ts-expect-error - accessToken cannot be mixed with contact fields.
            phoneNumber: '',
          },
        };

        const expectedError = new Error(
          '`customer` must contain either `accessToken` or both `email` and `phoneNumber`, but not both',
        );

        expect(instance.configureAcceleratedCheckouts(invalidConfig)).toBe(
          false,
        );
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('validates required merchantIdentifier when Apple Pay is configured', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig = {
          ...acceleratedConfig,
          wallets: {
            applePay: {
              contactFields: ['email'] as ApplePayContactField[],
              merchantIdentifier: '',
            },
          },
        };

        const expectedError = new Error(
          '`wallets.applePay.merchantIdentifier` is required',
        );

        expect(instance.configureAcceleratedCheckouts(invalidConfig)).toBe(
          false,
        );
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('validates required contactFields when Apple Pay is configured', async () => {
        const instance = new ShopifyCheckout();
        const invalidConfig = {
          ...acceleratedConfig,
          wallets: {
            applePay: {
              contactFields: ['invalid'],
              merchantIdentifier: 'merchant.test.com',
            },
          },
        };

        const expectedError = new Error(
          `'wallets.applePay.contactFields' contains unexpected values. Expected "email, phone", received "invalid"`,
        );

        expect(
          instance.configureAcceleratedCheckouts(invalidConfig as any),
        ).toBe(false);
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('does not throw when Apple Pay wallet is not configured', () => {
        const instance = new ShopifyCheckout();
        const configWithoutApplePay = {
          storefrontDomain: 'test-shop.myshopify.com',
          storefrontAccessToken: 'shpat_test_token',
        };
        NativeModule.configureAcceleratedCheckouts.mockReturnValue(true);

        expect(
          instance.configureAcceleratedCheckouts(configWithoutApplePay),
        ).toBe(true);
      });

      it('throws when a non-string value is given for supportedShippingCountries', () => {
        const instance = new ShopifyCheckout();
        const invalidConfig = {
          ...acceleratedConfig,
          wallets: {
            applePay: {
              contactFields: [],
              merchantIdentifier: 'merchant.test.com',
              supportedShippingCountries: [NaN],
            },
          },
        };

        const expectedError = new Error(
          `'wallets.applePay.supportedShippingCountries' contains unexpected values. Expects ISO 3166-1 alpha-2 country codes (e.g., "US", "CA", "GB").`,
        );

        expect(
          instance.configureAcceleratedCheckouts(invalidConfig as any),
        ).toBe(false);
        expect(console.error).toHaveBeenCalledWith(
          '[ShopifyCheckoutKit] Failed to configure accelerated checkouts with',
          expectedError,
        );
      });

      it('calls configureAcceleratedCheckouts with an empty array for supportShippingCountries when omitted', async () => {
        const instance = new ShopifyCheckout();

        instance.configureAcceleratedCheckouts({
          ...acceleratedConfig,
          wallets: {
            applePay: {
              contactFields: [],
              merchantIdentifier: 'merchant.test.com',
            },
          },
        });

        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledWith(
          'test-shop.myshopify.com',
          'shpat_test_token',
          'test@example.com',
          '+1234567890',
          null,
          'merchant.test.com',
          [],
          [],
        );
      });

      it('calls configureAcceleratedCheckouts with supportShippingCountries when given', async () => {
        const instance = new ShopifyCheckout();

        instance.configureAcceleratedCheckouts({
          ...acceleratedConfig,
          wallets: {
            applePay: {
              contactFields: [],
              merchantIdentifier: 'merchant.test.com',
              supportedShippingCountries: ['IE', 'CA'],
            },
          },
        });

        expect(NativeModule.configureAcceleratedCheckouts).toHaveBeenCalledWith(
          'test-shop.myshopify.com',
          'shpat_test_token',
          'test@example.com',
          '+1234567890',
          null,
          'merchant.test.com',
          [],
          ['IE', 'CA'],
        );
      });
    });

    describe('isAcceleratedCheckoutAvailable', () => {
      it('calls native isAcceleratedCheckoutAvailable on iOS', () => {
        const instance = new ShopifyCheckout();
        NativeModule.isAcceleratedCheckoutAvailable.mockReturnValue(true);

        const result = instance.isAcceleratedCheckoutAvailable();

        expect(result).toBe(true);
        expect(
          NativeModule.isAcceleratedCheckoutAvailable,
        ).toHaveBeenCalledTimes(1);
      });

      it('returns false on Android', () => {
        Platform.OS = 'android';
        const instance = new ShopifyCheckout();

        const result = instance.isAcceleratedCheckoutAvailable();

        expect(result).toBe(false);
        expect(
          NativeModule.isAcceleratedCheckoutAvailable,
        ).not.toHaveBeenCalled();
      });
    });
  });
});
