import {
  overrideWalletAdapterFactoryForTesting,
  type WalletAdapter,
  type WalletAdapterFactory,
} from "./wallets-adapter";

// Settles every element deterministically so no test depends on the production default.
const createTestWalletAdapter: WalletAdapterFactory = (): WalletAdapter => ({
  start: async () => ({ status: "unavailable", reason: "no_wallet" }),
  stop: () => {},
});

export function installTestWalletAdapterFactory(): void {
  overrideWalletAdapterFactoryForTesting(createTestWalletAdapter);
}

export function setWalletAdapterFactoryForTesting(nextFactory?: WalletAdapterFactory): void {
  overrideWalletAdapterFactoryForTesting(nextFactory ?? createTestWalletAdapter);
}
