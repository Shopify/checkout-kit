// Stands in for a production entry that selects the PW adapter, which uses this loader.
import { portableWalletsRuntimeLoader } from "../../src/wallets-runtime-loader";
import { createPortableWalletsAdapter } from "../../src/wallets-portable-adapter";

export async function loadPortableWallets(language: string): Promise<string> {
  const elements = await portableWalletsRuntimeLoader.load(language);
  return elements.createCartElement().localName;
}

export async function fetchCartForLanguage(language: string): Promise<void> {
  type GetApiClient = () => {
    fetchCart(request: {
      id: string;
      instrumentName: string;
      startingCheckout: boolean;
    }): Promise<unknown>;
  };
  let provideClient!: (getApiClient: GetApiClient) => void;
  const clientReady = new Promise<GetApiClient>((resolve) => {
    provideClient = resolve;
  });
  const adapter = createPortableWalletsAdapter({
    bootstrapClient: { load: async () => ({}) },
    createBootstrapInput: () => ({
      configuration: {
        walletConfigs: [],
        buyerCountry: "FR",
        buyerCurrency: "EUR",
        accessToken: "fixture-storefront-token",
      },
      context: { requiresShipping: true, hasSellingPlan: false },
    }),
    createDatasource: () => ({
      datasource: (dependencies) => {
        provideClient((dependencies as { getApiClient: GetApiClient }).getApiClient);
        // Exercise PW's API client without starting any payment-provider SDKs.
        return { getReadiness: () => "unsupported" };
      },
    }),
  });
  const mount = document.createElement("div");
  document.body.append(mount);
  const outcome = adapter
    .start({
      mode: "cart",
      inputs: {
        storeDomain: "fixture-store.example",
        country: "FR",
        language,
        cartId: "fixture-cart",
      },
      credentials: { storefrontAccessToken: "fixture-storefront-token" },
      walletCount: undefined,
      disabled: false,
      layout: "horizontal",
      mount,
      signal: new AbortController().signal,
    })
    .catch(() => {});
  try {
    const getApiClient = await Promise.race([
      clientReady,
      outcome.then(() => {
        throw new Error("PW did not initialize its data source.");
      }),
    ]);
    await getApiClient().fetchCart({
      id: "fixture-cart",
      instrumentName: "ShopPay",
      startingCheckout: false,
    });
  } finally {
    adapter.stop();
    mount.remove();
    await outcome;
  }
}
