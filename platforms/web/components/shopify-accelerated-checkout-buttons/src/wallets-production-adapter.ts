import type { WalletAdapterFactory } from "./wallets-adapter";
import { createWalletBootstrapClient } from "./wallets-bootstrap-client";
import { fetchWalletBootstrap } from "./wallets-bootstrap-transport";
import { createWalletBootstrapInput, createWalletDatasource } from "./wallets-headless-datasource";
import { createPortableWalletsAdapterFactory } from "./wallets-portable-adapter";

/**
 * The adapter factory Checkout Kit ships: the storefront wallet bootstrap, PW's bundled
 * production runtime and the headless DataSource.
 */
export function createProductionWalletAdapterFactory(): WalletAdapterFactory {
  return createPortableWalletsAdapterFactory({
    bootstrapClient: createWalletBootstrapClient(fetchWalletBootstrap),
    createBootstrapInput: createWalletBootstrapInput,
    createDatasource: createWalletDatasource,
  });
}
