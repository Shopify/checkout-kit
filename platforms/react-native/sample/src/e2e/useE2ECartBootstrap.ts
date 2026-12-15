import {useCallback, useMemo, useRef} from 'react';
import {Alert} from 'react-native';
import {useShopifyCheckout} from '@shopify/checkout-kit-react-native';
import type {BuyerIdentityMode} from '../auth/types';
import {useCart} from '../context/Cart';
import {useConfig} from '../context/Config';
import useShopify from '../hooks/useShopify';
import {checkoutEventCallbacks} from './checkoutEventLog';
import {
  checkoutLifecycleCallbacks,
  checkoutLifecycleLog,
} from './checkoutLifecycleLog';
import {E2EController, type E2ECommandTarget} from './controller';
import {preloadObservation} from './preloadObservation';

type UseE2ECartBootstrapOptions = {
  onCartReady: () => void;
};

export function useE2ECartBootstrap({onCartReady}: UseE2ECartBootstrapOptions) {
  const {seedCart, clearCart} = useCart();
  const {queries} = useShopify();
  const [fetchProducts] = queries.products;
  const {appConfig, setAppConfig} = useConfig();
  const {present, dismiss, preload, clearPreload, setConfig} =
    useShopifyCheckout();

  const target = useMemo<E2ECommandTarget>(() => {
    let selectedBuyerIdentityMode: BuyerIdentityMode | undefined;

    return {
      async prepare() {
        // A control link means an E2E run, so the app shows the preload markers from now on.
        // The diagnostics start before any command can ask for a preload, because on iOS
        // they clear it.
        await preloadObservation.start();
      },
      async selectBuyerIdentityMode(mode) {
        selectedBuyerIdentityMode = mode;
      },
      async resetCart() {
        clearCart();
      },
      async variantId(productIndex) {
        const {data} = await fetchProducts();
        const product = data?.products.edges[productIndex]?.node;
        const variantId = product?.variants.edges[0]?.node.id;

        if (!variantId) {
          throw new Error(`No product at index ${productIndex}`);
        }

        return variantId;
      },
      async addCartLine(variantId, quantity) {
        await seedCart(variantId, quantity, selectedBuyerIdentityMode);
      },
      async showCart() {
        onCartReady();
      },
      async presentCheckout(url) {
        // Count every call, also one that the kit ignores because checkout is already open.
        checkoutLifecycleLog.recordPresentCall();
        // The event log takes the start, update, completion and failure callbacks, and the
        // lifecycle log takes the dismissal callback, so neither set replaces the other's.
        present(url, {
          ...checkoutEventCallbacks(),
          ...checkoutLifecycleCallbacks(),
        });
      },
      async closeCheckout() {
        dismiss();
      },
      async preloadCheckout(url) {
        const request = preloadObservation.recordStandInRequest();

        preload(url, {
          onStateChange: state =>
            preloadObservation.recordStandInState(request, state),
        });
      },
      async clearPreload() {
        clearPreload();
      },
      async setPreloadingEnabled(enabled) {
        setAppConfig(
          {...appConfig, checkoutPreloadingEnabled: enabled},
          {persist: false},
        );
        // The provider applies the new setting after it renders. Applying it here as well lets
        // the next command find it in place.
        await setConfig({preloading: enabled});
      },
      async report(failure) {
        Alert.alert('E2E command failed', failure);
      },
    };
  }, [
    appConfig,
    clearCart,
    clearPreload,
    dismiss,
    fetchProducts,
    onCartReady,
    present,
    preload,
    seedCart,
    setAppConfig,
    setConfig,
  ]);

  const controllerRef = useRef<E2EController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new E2EController(target);
  }
  controllerRef.current.setTarget(target);

  return useCallback((url: string) => controllerRef.current!.handle(url), []);
}
