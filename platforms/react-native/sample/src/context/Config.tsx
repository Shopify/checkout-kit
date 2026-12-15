import type {PropsWithChildren} from 'react';
import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {ApplePayStyle} from '@shopify/checkout-kit-react-native';
import EncryptedStorage from 'react-native-encrypted-storage';
import {AppearanceOption, useTheme} from './Theme';
import {BuyerIdentityMode} from '../auth/types';

export interface AppConfig {
  appearance: AppearanceOption;
  buyerIdentityMode: BuyerIdentityMode;
  applePayStyle?: ApplePayStyle;
  checkoutPreloadingEnabled: boolean;
}

interface SetAppConfigOptions {
  /**
   * Saves the configuration for the next launch. Defaults to `true`. A control link turns this
   * off: on iOS the saved value is in the keychain, and a test's clean launch keeps the keychain.
   */
  persist?: boolean;
}

interface Context {
  appConfig: AppConfig;
  setAppConfig: (config: AppConfig, options?: SetAppConfigOptions) => void;
}

const CONFIG_STORAGE_KEY = 'app_config';

const defaultAppConfig: AppConfig = {
  appearance: AppearanceOption.appAutomatic,
  buyerIdentityMode: BuyerIdentityMode.Guest,
  applePayStyle: ApplePayStyle.automatic,
  checkoutPreloadingEnabled: true,
};

const ConfigContext = createContext<Context>({
  appConfig: defaultAppConfig,
  setAppConfig: () => undefined,
});

export const ConfigProvider: React.FC<
  PropsWithChildren<{config?: AppConfig}>
> = ({children, config}) => {
  const [appConfig, setInternalAppConfig] =
    useState<AppConfig>(defaultAppConfig);
  const {setAppearance} = useTheme();

  useEffect(() => {
    async function restoreConfig() {
      try {
        const raw = await EncryptedStorage.getItem(CONFIG_STORAGE_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as Partial<AppConfig>;
          const restored: AppConfig = {
            ...defaultAppConfig,
            ...config,
            ...saved,
          };
          setInternalAppConfig(restored);
          setAppearance(restored.appearance);
          return;
        }
      } catch {}
      const seeded: AppConfig = {...defaultAppConfig, ...config};
      setInternalAppConfig(seeded);
      setAppearance(seeded.appearance);
    }
    restoreConfig();
  }, [config, setAppearance]);

  const setAppConfig = useCallback(
    (newConfig: AppConfig, {persist = true}: SetAppConfigOptions = {}) => {
      console.groupCollapsed('APP CONFIG UPDATE');
      console.log(newConfig);
      console.groupEnd();
      setInternalAppConfig(newConfig);

      if (persist) {
        EncryptedStorage.setItem(
          CONFIG_STORAGE_KEY,
          JSON.stringify(newConfig),
        ).catch(() => {});
      }
    },
    [],
  );

  const value = useMemo(
    () => ({
      appConfig,
      setAppConfig,
    }),
    [appConfig, setAppConfig],
  );

  return (
    <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>
  );
};

export const useConfig = () => React.useContext(ConfigContext);
