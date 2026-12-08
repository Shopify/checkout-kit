import React from 'react';
import {render, act} from '@testing-library/react-native';
import {NativeModules, Platform} from 'react-native';
import {ShopifyCheckoutProvider, useShopifyCheckout} from '../components/shopify-checkout/src/context';
import {
  ApplePayContactField,
  CheckoutAppearanceType,
  CheckoutColorScheme,
  type Configuration,
  LogLevel,
} from '../src';
import {__resetPreloadForTests} from '../internal/core/src/preload';

const checkoutUrl = 'https://shopify.com/checkout';
const config: Configuration = {
  appearance: {
    type: CheckoutAppearanceType.app,
    colorScheme: CheckoutColorScheme.automatic,
  },
};

jest.mock('react-native');

const HookTestComponent = ({
  onHookValue,
}: {
  onHookValue: (value: any) => void;
}) => {
  const hookValue = useShopifyCheckout();
  onHookValue(hookValue);
  return null;
};

const MockChild = () => null;

describe('ShopifyCheckoutProvider', () => {
  const TestComponent = ({children}: {children: React.ReactNode}) => (
    <ShopifyCheckoutProvider configuration={config}>
      {children}
    </ShopifyCheckoutProvider>
  );

  afterEach(() => {
    for (const [dispatch] of NativeModules.ShopifyCheckoutKit.onDispatch.mock
      .calls)
      dispatch(JSON.stringify({type: 'dismiss'}));
    __resetPreloadForTests();
    jest.clearAllMocks();
  });

  it('renders without crashing', () => {
    const component = render(
      <TestComponent>
        <MockChild />
      </TestComponent>,
    );

    expect(component).toBeTruthy();
  });

  it('creates ShopifyCheckout instance with configuration', () => {
    render(
      <TestComponent>
        <MockChild />
      </TestComponent>,
    );

    expect(NativeModules.ShopifyCheckoutKit.setConfig).toHaveBeenCalledWith(
      config,
    );
  });

  it('skips configuration when no configuration is provided', () => {
    render(
      <ShopifyCheckoutProvider>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    expect(NativeModules.ShopifyCheckoutKit.setConfig).not.toHaveBeenCalled();
    expect(
      NativeModules.ShopifyCheckoutKit.configureAcceleratedCheckouts,
    ).not.toHaveBeenCalled();
  });

  it('configures accelerated checkouts when provided', async () => {
    (Platform as any).Version = '17.0';
    (
      NativeModules.ShopifyCheckoutKit
        .configureAcceleratedCheckouts as unknown as {mockReturnValue: any}
    ).mockReturnValue(true);

    const configWithAccelerated: Configuration = {
      ...config,
      acceleratedCheckouts: {
        storefrontDomain: 'test-shop.myshopify.com',
        storefrontAccessToken: 'shpat_test_token',
        customer: {
          email: 'test@example.com',
          phoneNumber: '+123',
        },
        wallets: {
          applePay: {
            merchantIdentifier: 'merchant.test',
            contactFields: [ApplePayContactField.email],
          },
        },
      },
    };

    render(
      <ShopifyCheckoutProvider configuration={configWithAccelerated}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(
      NativeModules.ShopifyCheckoutKit.configureAcceleratedCheckouts,
    ).toHaveBeenCalledWith(
      'test-shop.myshopify.com',
      'shpat_test_token',
      'test@example.com',
      '+123',
      null,
      'merchant.test',
      ['email'],
      [],
    );
  });

  it('keeps a mount-time preload when the configuration is stable', () => {
    const PreloadOnMount = () => {
      const {preload} = useShopifyCheckout();
      React.useEffect(() => {
        preload(checkoutUrl);
      }, [preload]);
      return null;
    };

    const {rerender} = render(
      <TestComponent>
        <PreloadOnMount />
      </TestComponent>,
    );
    rerender(
      <TestComponent>
        <PreloadOnMount />
      </TestComponent>,
    );

    const {setConfig, preload} = NativeModules.ShopifyCheckoutKit;
    const nativeCalls = [
      ...setConfig.mock.invocationCallOrder.map((at: number) => [at, 'setConfig']),
      ...preload.mock.invocationCallOrder.map((at: number) => [at, 'preload']),
    ]
      .sort(([a], [b]) => (a as number) - (b as number))
      .map(([, name]) => name);
    expect(nativeCalls).toEqual(['setConfig', 'preload']);
  });

  it('applies a new configuration object', () => {
    const newConfig: Configuration = {
      appearance: {
        type: CheckoutAppearanceType.app,
        colorScheme: CheckoutColorScheme.dark,
      },
    };
    const {rerender} = render(
      <ShopifyCheckoutProvider configuration={config}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    rerender(
      <ShopifyCheckoutProvider configuration={newConfig}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    expect(NativeModules.ShopifyCheckoutKit.setConfig.mock.calls).toEqual([
      [config],
      [newConfig],
    ]);
  });

  it('applies the initial configuration object again after a change', () => {
    const newConfig: Configuration = {
      appearance: {
        type: CheckoutAppearanceType.app,
        colorScheme: CheckoutColorScheme.dark,
      },
    };
    const {rerender} = render(
      <ShopifyCheckoutProvider configuration={config}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    rerender(
      <ShopifyCheckoutProvider configuration={newConfig}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );
    rerender(
      <ShopifyCheckoutProvider configuration={config}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );

    expect(NativeModules.ShopifyCheckoutKit.setConfig.mock.calls).toEqual([
      [config],
      [newConfig],
      [config],
    ]);
  });

  it('logs a rejected initial configuration without an unhandled rejection', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const error = new Error('native failure');
    NativeModules.ShopifyCheckoutKit.setConfig.mockRejectedValueOnce(error);

    render(
      <TestComponent>
        <MockChild />
      </TestComponent>,
    );
    // Jest fails the test if a rejection is still unhandled here.
    await act(() => new Promise(resolve => setImmediate(resolve)));

    expect(errorSpy).toHaveBeenCalledWith(
      '[ShopifyCheckoutKit] Failed to apply the initial configuration with',
      error,
    );
    errorSpy.mockRestore();
  });

  it('logs a rejected configuration prop update without an unhandled rejection', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const error = new Error('native failure');
    const newConfig: Configuration = {title: 'Updated checkout'};
    const {rerender} = render(
      <ShopifyCheckoutProvider configuration={config}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );
    NativeModules.ShopifyCheckoutKit.setConfig.mockRejectedValueOnce(error);

    rerender(
      <ShopifyCheckoutProvider configuration={newConfig}>
        <MockChild />
      </ShopifyCheckoutProvider>,
    );
    // Jest fails the test if a rejection is still unhandled here.
    await act(() => new Promise(resolve => setImmediate(resolve)));

    expect(NativeModules.ShopifyCheckoutKit.setConfig).toHaveBeenLastCalledWith(
      newConfig,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      '[ShopifyCheckoutKit] Failed to apply the configuration prop with',
      error,
    );
    errorSpy.mockRestore();
  });

  describe('acceleratedCheckoutsAvailable', () => {
    const configWithAccelerated: Configuration = {
      ...config,
      acceleratedCheckouts: {
        storefrontDomain: 'test-shop.myshopify.com',
        storefrontAccessToken: 'shpat_test_token',
      },
    };
    let hookValue: ReturnType<typeof useShopifyCheckout> | undefined;
    const renderProvider = () =>
      render(
        <ShopifyCheckoutProvider configuration={configWithAccelerated}>
          <HookTestComponent onHookValue={value => (hookValue = value)} />
        </ShopifyCheckoutProvider>,
      );

    beforeEach(() => {
      Platform.OS = 'ios';
      Object.defineProperty(Platform, 'Version', {
        configurable: true,
        value: '17.0',
      });
      NativeModules.ShopifyCheckoutKit.configureAcceleratedCheckouts.mockReturnValue(
        true,
      );
    });

    it('becomes true once the initial configuration applies', async () => {
      renderProvider();
      await act(() => new Promise(resolve => setImmediate(resolve)));

      expect(hookValue?.acceleratedCheckoutsAvailable).toBe(true);
    });

    it('updates readiness when the hook applies configuration', async () => {
      render(
        <ShopifyCheckoutProvider>
          <HookTestComponent onHookValue={value => (hookValue = value)} />
        </ShopifyCheckoutProvider>,
      );
      expect(hookValue?.acceleratedCheckoutsAvailable).toBe(false);

      await act(async () => {
        await hookValue!.setConfig(configWithAccelerated);
      });

      expect(hookValue?.acceleratedCheckoutsAvailable).toBe(true);
    });

    it('stays false when native rejects the initial configuration', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      NativeModules.ShopifyCheckoutKit.setConfig.mockRejectedValueOnce(
        new Error('unreadable'),
      );

      renderProvider();
      await act(() => new Promise(resolve => setImmediate(resolve)));

      expect(
        NativeModules.ShopifyCheckoutKit.configureAcceleratedCheckouts,
      ).not.toHaveBeenCalled();
      expect(hookValue?.acceleratedCheckoutsAvailable).toBe(false);
      errorSpy.mockRestore();
    });
  });
});

describe('useShopifyCheckout', () => {
  const Wrapper = ({children}: {children: React.ReactNode}) => (
    <ShopifyCheckoutProvider configuration={config}>
      {children}
    </ShopifyCheckoutProvider>
  );

  afterEach(() => {
    for (const [dispatch] of NativeModules.ShopifyCheckoutKit.onDispatch.mock
      .calls)
      dispatch(JSON.stringify({type: 'dismiss'}));
    __resetPreloadForTests();
    jest.clearAllMocks();
  });

  it('provides present function and calls native present when no callbacks are passed', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    act(() => {
      hookValue.present(checkoutUrl);
    });

    expect(NativeModules.ShopifyCheckoutKit.present).toHaveBeenCalledWith(
      checkoutUrl,
      'default',
      expect.any(Function),
    );
  });

  it('subscribes to dispatch events when callbacks are supplied', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    const onDismiss = jest.fn();
    const onFail = jest.fn();
    const onGeolocationRequest = jest.fn();

    act(() => {
      hookValue.present(checkoutUrl, {onDismiss, onFail, onGeolocationRequest});
    });

    expect(NativeModules.ShopifyCheckoutKit.onDispatch).toHaveBeenCalledWith(
      expect.any(Function),
    );
    expect(NativeModules.ShopifyCheckoutKit.present).toHaveBeenCalledWith(
      checkoutUrl,
      'default',
      expect.any(Function),
    );
  });

  it('does not call present with empty checkoutUrl', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    act(() => {
      hookValue.present('');
    });

    expect(NativeModules.ShopifyCheckoutKit.present).not.toHaveBeenCalled();
  });

  it('provides preload function and forwards observation options', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    const onStateChange = jest.fn();
    let subscription: {state: unknown; remove(): void} | undefined;
    act(() => {
      subscription = hookValue.preload(checkoutUrl, {onStateChange});
    });

    expect(NativeModules.ShopifyCheckoutKit.preload).toHaveBeenCalledWith(
      checkoutUrl,
      expect.any(String),
    );
    expect(subscription?.state).toEqual({type: 'idle'});
  });

  it('does not preload an empty checkout URL', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    let subscription;
    act(() => {
      subscription = hookValue.preload('');
    });

    expect(subscription).toBeUndefined();
    expect(NativeModules.ShopifyCheckoutKit.preload).not.toHaveBeenCalled();
  });

  it('provides clearPreload function', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    act(() => {
      hookValue.clearPreload();
    });

    expect(NativeModules.ShopifyCheckoutKit.clearPreload).toHaveBeenCalled();
  });

  it('forwards the native link policy through the provider present function', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    act(() => {
      hookValue.present(checkoutUrl, {
        linkAction: 'handled',
        onStart: jest.fn(),
      });
    });

    expect(NativeModules.ShopifyCheckoutKit.onDispatch).toHaveBeenCalledWith(
      expect.any(Function),
    );
    expect(NativeModules.ShopifyCheckoutKit.present).toHaveBeenCalledWith(
      checkoutUrl,
      'handled',
      expect.any(Function),
    );
  });

  it('provides dismiss function', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    act(() => {
      hookValue.dismiss();
    });

    expect(NativeModules.ShopifyCheckoutKit.dismiss).toHaveBeenCalled();
  });

  it('provides setConfig function', async () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    const newConfig: Configuration = {
      appearance: {
        type: CheckoutAppearanceType.app,
        colorScheme: CheckoutColorScheme.light,
      },
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );
    NativeModules.ShopifyCheckoutKit.setConfig.mockResolvedValueOnce({
      appearance: {type: 'app', colorScheme: 'light'},
      logLevel: 'error',
      preloading: true,
    });
    let returned: Promise<Configuration> | undefined;
    act(() => {
      returned = hookValue.setConfig(newConfig);
    });

    expect(NativeModules.ShopifyCheckoutKit.setConfig).toHaveBeenCalledWith(
      newConfig,
    );
    await expect(returned).resolves.toStrictEqual({
      appearance: {
        type: CheckoutAppearanceType.app,
        colorScheme: CheckoutColorScheme.light,
      },
      logLevel: LogLevel.error,
      preloading: true,
    });
  });

  it('passes a native setConfig rejection to the caller', async () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const error = new Error('native failure');

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );
    NativeModules.ShopifyCheckoutKit.setConfig.mockRejectedValueOnce(error);

    await expect(hookValue.setConfig({title: 'Updated checkout'})).rejects.toBe(
      error,
    );
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('provides getConfig function', async () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    const config = hookValue.getConfig();
    expect(config).toEqual({
      appearance: {type: 'app', colorScheme: 'automatic'},
      logLevel: 'error',
      preloading: true,
      telemetry: true,
    });

    expect(NativeModules.ShopifyCheckoutKit.getConfig).toHaveBeenCalled();
  });

  it('provides version from the instance', () => {
    let hookValue: any;
    const onHookValue = (value: any) => {
      hookValue = value;
    };

    render(
      <Wrapper>
        <HookTestComponent onHookValue={onHookValue} />
      </Wrapper>,
    );

    expect(hookValue.version).toBe('0.7.0');
  });
});

describe('ShopifyCheckoutContext without provider', () => {
  it('throws error when hook is used without provider', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();

    expect(() => {
      render(<HookTestComponent onHookValue={() => {}} />);
    }).toThrow(
      'useShopifyCheckout must be used from within a ShopifyCheckoutContext',
    );

    errorSpy.mockRestore();
  });
});
