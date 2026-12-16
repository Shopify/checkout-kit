import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapter, WalletAdapterOutcome, WalletAdapterRequest } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import { type ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  ShopifyAcceleratedCheckoutErrorEvent,
  ShopifyAcceleratedCheckoutRenderEvent,
} from "./wallets-events";
import type {
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutErrorCode,
  AcceleratedCheckoutError,
} from "./shopify-accelerated-checkout-buttons.types";

// Every entry point feeds the same resolver, so each invalid input must be reported
// the same way whether it arrives as markup, an attribute, a property, or a patch.

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });
const ready: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] };

type Property = keyof ShopifyAcceleratedCheckoutButtons & string;

const baseAttributes: Readonly<Record<string, string>> = {
  "store-domain": "example.myshopify.com",
  country: "CA",
  language: "EN",
  "variant-id": "gid://shopify/ProductVariant/1",
};

const baseProperties = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "test-storefront-token",
  country: "CA",
  language: "EN",
  variantId: "gid://shopify/ProductVariant/1",
} as const;

/** One input, mounted through each entry point that can express it. */
interface MountInput {
  readonly name: string;
  /** The input as an attribute, when an attribute can express it. */
  readonly attribute?: readonly [name: string, value: string];
  /** The input as a property, when a property can express it. */
  readonly property?: readonly [name: Property, value: unknown];
}

interface InvalidCase extends MountInput {
  readonly code: AcceleratedCheckoutErrorCode;
}

const invalidCases: ReadonlyArray<InvalidCase> = [
  {
    name: "padded country",
    code: "configuration_invalid",
    attribute: ["country", "CA "],
    property: ["country", "CA "],
  },
  {
    name: "empty store domain",
    code: "configuration_invalid",
    attribute: ["store-domain", ""],
    property: ["storeDomain", ""],
  },
  { name: "non-string language", code: "configuration_invalid", property: ["language", 124] },
  {
    name: "unknown layout",
    code: "configuration_invalid",
    attribute: ["layout", "grid"],
    property: ["layout", "grid"],
  },
  {
    name: "negative walletCount",
    code: "configuration_invalid",
    attribute: ["wallet-count", "-1"],
    property: ["walletCount", -1],
  },
  {
    name: "fractional walletCount",
    code: "configuration_invalid",
    attribute: ["wallet-count", "1.5"],
    property: ["walletCount", 1.5],
  },
  {
    name: "NaN walletCount",
    code: "configuration_invalid",
    attribute: ["wallet-count", "NaN"],
    property: ["walletCount", Number.NaN],
  },
  {
    name: "infinite walletCount",
    code: "configuration_invalid",
    attribute: ["wallet-count", "Infinity"],
    property: ["walletCount", Number.POSITIVE_INFINITY],
  },
  {
    name: "boolean walletCount property",
    code: "configuration_invalid",
    property: ["walletCount", true],
  },
  {
    name: "string walletCount property",
    code: "configuration_invalid",
    property: ["walletCount", "2"],
  },
  {
    name: "empty string walletCount property",
    code: "configuration_invalid",
    property: ["walletCount", ""],
  },
  {
    name: "padded product variant",
    code: "configuration_invalid",
    attribute: ["variant-id", " gid://shopify/ProductVariant/1"],
    property: ["variantId", " gid://shopify/ProductVariant/1"],
  },
  {
    name: "non-string product variant",
    code: "configuration_invalid",
    property: ["variantId", 1],
  },
  {
    name: "blank selling plan",
    code: "configuration_invalid",
    attribute: ["selling-plan-id", " "],
    property: ["sellingPlanId", " "],
  },
  {
    name: "cart identifier alongside Buy now input",
    code: "configuration_invalid",
    property: ["cartId", "existing-cart-reference"],
  },
  {
    name: "non-function onCartRequest",
    code: "configuration_invalid",
    property: ["onCartRequest", "created-cart-reference"],
  },
];

interface EntryPoint {
  readonly name: string;
  /** Creates a connected element whose otherwise valid Buy now input includes `input`. */
  readonly mount: (input: MountInput) => ShopifyAcceleratedCheckoutButtons;
}

function entryPointsFor(input: MountInput): ReadonlyArray<EntryPoint> {
  const attributeEntryPoints: ReadonlyArray<EntryPoint> = [
    { name: "HTML markup", mount: mountFromMarkup },
    { name: "setAttribute (React 18)", mount: mountWithAttribute },
  ];
  const propertyEntryPoints: ReadonlyArray<EntryPoint> = [
    { name: "property setter (React 19)", mount: mountWithProperty },
    { name: "configure()", mount: mountWithConfigure },
    { name: "own property replayed on connect", mount: mountWithOwnProperty },
  ];
  return [
    ...(input.attribute ? attributeEntryPoints : []),
    ...(input.property ? propertyEntryPoints : []),
  ];
}

function mountFromMarkup({ attribute }: MountInput): ShopifyAcceleratedCheckoutButtons {
  const attributes = { ...baseAttributes, [attribute![0]]: attribute![1] };
  const host = document.createElement("div");
  const markup = Object.entries(attributes)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ");
  host.innerHTML = `<${tagName} ${markup}></${tagName}>`;
  const element = host.firstElementChild as ShopifyAcceleratedCheckoutButtons;
  element.onCartRequest = onCartRequest;
  element.storefrontAccessToken = "test-storefront-token";
  return connect(element);
}

function mountWithAttribute({ attribute }: MountInput): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  for (const [name, value] of Object.entries(baseAttributes)) element.setAttribute(name, value);
  element.onCartRequest = onCartRequest;
  element.storefrontAccessToken = "test-storefront-token";
  element.setAttribute(attribute![0], attribute![1]);
  return connect(element);
}

function mountWithProperty({ property }: MountInput): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  Object.assign(element, baseProperties, { onCartRequest });
  Object.assign(element, { [property![0]]: property![1] });
  return connect(element);
}

function mountWithConfigure({ property }: MountInput): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  element.configure({ ...baseProperties, onCartRequest, [property![0]]: property![1] } as never);
  return connect(element);
}

function mountWithOwnProperty({ property }: MountInput): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  element.configure({ ...baseProperties, onCartRequest });
  // An own property shadowing the accessor, as a framework leaves when it assigns before the
  // class is defined. happy-dom replaces nodes on upgrade, so a real upgrade, with its queued
  // attribute callbacks, is covered by the stale-callback test below instead.
  Object.defineProperty(element, property![0], {
    configurable: true,
    writable: true,
    value: property![1],
  });
  return connect(element);
}

function connect(element: ShopifyAcceleratedCheckoutButtons): ShopifyAcceleratedCheckoutButtons {
  document.body.append(element);
  return element;
}

function installAdapter() {
  const adapter = {
    start: vi.fn(async (_request: WalletAdapterRequest) => ready),
    stop: vi.fn(),
  } satisfies WalletAdapter;
  setWalletAdapterFactoryForTesting(() => adapter);
  return adapter;
}

let testListeners = new AbortController();

function recordErrorEvents(): AcceleratedCheckoutError[] {
  const errors: AcceleratedCheckoutError[] = [];
  document.body.addEventListener(
    "error",
    (event) =>
      // `error` is also a native event name, so a document listener types it as `ErrorEvent`.
      errors.push((event as unknown as ShopifyAcceleratedCheckoutErrorEvent).detail.error),
    { capture: true, signal: testListeners.signal },
  );
  return errors;
}

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  testListeners.abort();
  testListeners = new AbortController();
  setWalletAdapterFactoryForTesting();
  document.body.replaceChildren();
});

describe("invalid configuration is reported the same through every entry point", () => {
  describe.each(invalidCases)("$name", (input) => {
    it.each(entryPointsFor(input).map((entryPoint) => [entryPoint.name, entryPoint] as const))(
      "via %s",
      async (_name, entryPoint) => {
        const adapter = installAdapter();
        const errorEvents = recordErrorEvents();

        const element = entryPoint.mount(input);

        const expected = { code: input.code };
        await vi.waitFor(() => expect(element.error).toEqual(expected));
        expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
        expect(errorEvents).toEqual([expected]);
        expect(adapter.start).not.toHaveBeenCalled();
      },
    );
  });
});

describe("valid configuration resolves the same through every entry point", () => {
  const expectedRequest = {
    walletCount: 2,
    layout: "vertical",
  };

  it.each([
    [
      "HTML markup",
      () => {
        const host = document.createElement("div");
        host.innerHTML = `<${tagName} store-domain="example.myshopify.com" country="CA" language="EN" variant-id="gid://shopify/ProductVariant/1" wallet-count="2" layout="vertical"></${tagName}>`;
        return host.firstElementChild as ShopifyAcceleratedCheckoutButtons;
      },
    ],
    [
      "property setters",
      () =>
        Object.assign(document.createElement(tagName), baseProperties, {
          walletCount: 2,
          layout: "vertical",
        }),
    ],
    [
      "configure()",
      () => {
        const element = document.createElement(tagName);
        element.configure({
          ...baseProperties,
          walletCount: 2,
          layout: "vertical",
        });
        return element;
      },
    ],
    [
      "own properties replayed on connect",
      () => {
        const element = document.createElement(tagName);
        element.configure(baseProperties);
        for (const [name, value] of Object.entries({
          walletCount: 2,
          layout: "vertical",
        })) {
          Object.defineProperty(element, name, { configurable: true, writable: true, value });
        }
        return element;
      },
    ],
  ])("via %s", async (_name, create) => {
    const adapter = installAdapter();
    const element = create();
    element.onCartRequest = onCartRequest;
    element.storefrontAccessToken = "test-storefront-token";
    connect(element);

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining(expectedRequest));
    expect(element.error).toBeUndefined();
    expect(element.walletCount).toBe(2);
    expect(element.layout).toBe("vertical");
  });
});

describe("typed properties take only their declared type", () => {
  // Untyped React 19 JSX such as walletCount="2" sets the property to a string. Only the
  // attribute is text, so the string is rejected and isn't reflected as a valid attribute.
  it.each([
    ["walletCount", "2", "wallet-count"],
    ["walletCount", "", "wallet-count"],
  ] as const)("rejects %s = %j without reflecting it", async (property, value, attribute) => {
    installAdapter();
    const element = mountWithProperty({ name: property, property: [property, value] });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.hasAttribute(attribute)).toBe(false);
  });

  it("replaces a valid attribute when walletCount is set to a string", async () => {
    installAdapter();
    const element = mountWithAttribute({ name: "wallet count", attribute: ["wallet-count", "2"] });

    element.walletCount = "3" as never;

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.hasAttribute("wallet-count")).toBe(false);
    expect(element.walletCount).toBeUndefined();
  });

  it.each([
    [3, 3],
    // Unset: every wallet.
    [null, undefined],
    [undefined, undefined],
  ] as const)("resets the error when walletCount = %s replaces a string", async (value, count) => {
    const adapter = installAdapter();
    const element = mountWithProperty({ name: "wallet count", property: ["walletCount", "2"] });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.walletCount = value;

    await vi.waitFor(() => expect(element.error).toBeUndefined());
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining({ walletCount: count }));
  });

  it.each([
    ["walletCount", null],
    ["walletCount", undefined],
  ] as const)("treats %s = %s as unset", async (property, value) => {
    const adapter = installAdapter();

    mountWithProperty({ name: property, property: [property, value] });

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    // Unset shows every wallet.
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining({ walletCount: undefined }));
  });
});

describe("markup alone", () => {
  it("configures cart mode with the storefront-access-token and cart-id attributes", async () => {
    const adapter = installAdapter();
    const host = document.createElement("div");
    host.innerHTML = `<${tagName} store-domain="example.myshopify.com" country="CA" language="EN" storefront-access-token="markup-token" cart-id="existing-cart-reference"></${tagName}>`;
    connect(host.firstElementChild as ShopifyAcceleratedCheckoutButtons);

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(adapter.start).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "cart",
        credentials: { storefrontAccessToken: "markup-token" },
        inputs: expect.objectContaining({ cartId: "existing-cart-reference" }),
      }),
    );
  });

  it.each([
    ["storefrontAccessToken", "storefront-access-token", 123],
    ["cartId", "cart-id", 123],
  ] as const)(
    "rejects a non-string %s and recovers when the attribute replaces it",
    async (property, attribute, value) => {
      installAdapter();
      const element = document.createElement(tagName);
      element.configure({
        ...baseProperties,
        ...(property === "cartId" ? { variantId: undefined } : { onCartRequest }),
      });
      Object.assign(element, { [property]: value });
      connect(element);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      expect(element.hasAttribute(attribute)).toBe(false);

      element.setAttribute(
        attribute,
        property === "cartId" ? "existing-cart-reference" : "test-storefront-token",
      );
      await vi.waitFor(() => expect(element.error).toBeUndefined());
    },
  );
});

describe("wallet-count of zero", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  const zero: MountInput = {
    name: "zero",
    attribute: ["wallet-count", "0"],
    property: ["walletCount", 0],
  };
  it.each(entryPointsFor(zero).map((entryPoint) => [entryPoint.name, entryPoint] as const))(
    "shows no wallets, without setup, via %s",
    async (_name, entryPoint) => {
      const adapter = installAdapter();
      const errorEvents = recordErrorEvents();
      const renders: unknown[] = [];
      document.body.addEventListener(
        "render",
        (event) =>
          renders.push((event as ShopifyAcceleratedCheckoutRenderEvent).detail.availability),
        { capture: true, signal: testListeners.signal },
      );

      const element = entryPoint.mount(zero);

      const none = { state: "unavailable", reason: "no_wallet" };
      await vi.waitFor(() => expect(renders).toEqual([none]));
      expect(element.availability).toEqual(none);
      expect(element.error).toBeUndefined();
      expect(errorEvents).toEqual([]);
      expect(adapter.start).not.toHaveBeenCalled();
      // `log-level` defaults to `error`.
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it("warns once at log-level warn, and again only after a positive count replaces it", async () => {
    const adapter = installAdapter();
    const element = document.createElement(tagName);
    Object.assign(element, baseProperties, { onCartRequest, logLevel: "warn", walletCount: 0 });
    connect(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));

    element.setAttribute("wallet-count", "0");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalledOnce();

    expect(warn.mock.calls[0]).toEqual([
      "<shopify-accelerated-checkout-buttons>: wallet-count is 0, so no wallets show. Leave it out to show every wallet, or set how many to show.",
    ]);

    element.walletCount = 2;
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining({ walletCount: 2 }));

    element.walletCount = 0;
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
  });

  it("warns about a zero count once log-level allows it, though it was hidden before", async () => {
    installAdapter();
    const element = document.createElement(tagName);
    Object.assign(element, baseProperties, { onCartRequest, walletCount: 0 });
    connect(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
    expect(warn).not.toHaveBeenCalled();

    // A warning the default level hid wasn't given. The next change, with the count still 0,
    // gives it.
    element.logLevel = "warn";
    element.country = "US";

    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
  });

  it("stops running wallets when the count drops to zero", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({ name: "two", property: ["walletCount", 2] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.walletCount = 0;

    await vi.waitFor(() =>
      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" }),
    );
    expect(adapter.stop).toHaveBeenCalled();
  });
});

const walletCountAttribute: MountInput = {
  name: "wallet count attribute",
  attribute: ["wallet-count", "2"],
};

describe("decimal wallet-count attribute", () => {
  it.each(entryPointsFor(walletCountAttribute))('accepts "2" through $name', async ({ mount }) => {
    const adapter = installAdapter();

    const element = mount(walletCountAttribute);

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining({ walletCount: 2 }));
    expect(element.walletCount).toBe(2);
  });

  it.each(["-1", "1.5", "+2", "abc"])("rejects %j", async (value) => {
    installAdapter();
    const element = mountWithAttribute({ name: value, attribute: ["wallet-count", value] });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.getAttribute("wallet-count")).toBe(value);
  });
});

describe("unset and stale attribute input", () => {
  describe.each<MountInput>([
    { name: "empty layout", attribute: ["layout", ""], property: ["layout", ""] },
    {
      name: "empty selling plan",
      attribute: ["selling-plan-id", ""],
      property: ["sellingPlanId", ""],
    },
    { name: "empty cart identifier next to Buy now input", property: ["cartId", ""] },
    { name: "empty wallet-count attribute", attribute: ["wallet-count", ""] },
  ])("$name is unset", (input) => {
    it.each(entryPointsFor(input))("through $name", async ({ mount }) => {
      const adapter = installAdapter();

      const element = mount(input);

      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      expect(adapter.start).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "buy_now",
          layout: "horizontal",
          walletCount: undefined,
          inputs: expect.objectContaining({ cartId: undefined, sellingPlanId: undefined }),
        }),
      );
      expect(element.error).toBeUndefined();
    });
  });

  it("keeps an invalid property value when a stale callback reports a removed attribute", async () => {
    const adapter = installAdapter();
    const element = mountWithAttribute({
      name: "wallet-count markup",
      attribute: ["wallet-count", "2"],
    });
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    (element as unknown as { walletCount: unknown }).walletCount = true;
    // An upgrade queues this callback for the markup attribute before replaying properties.
    element.attributeChangedCallback("wallet-count", null, "2");

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.hasAttribute("wallet-count")).toBe(false);
  });

  it("stays invalid after removing an attribute that an invalid property value already removed", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({
      name: "non-string language",
      property: ["language", 124],
    });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    // Removing an absent attribute fires no callback, so only a new value clears the mark.
    element.removeAttribute("language");
    await Promise.resolve();
    expect(element.error?.code).toBe("configuration_invalid");

    element.language = "EN";
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(element.error).toBeUndefined();
  });
});

describe("mixing entry points", () => {
  it("clears an invalid property value when a valid attribute replaces it", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({
      name: "fractional walletCount",
      property: ["walletCount", 1.5],
    });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.setAttribute("wallet-count", "2");

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(adapter.start).toHaveBeenCalledWith(expect.objectContaining({ walletCount: 2 }));
    expect(element.error).toBeUndefined();
  });

  it("clears an invalid attribute when a valid property replaces it", async () => {
    const adapter = installAdapter();
    const element = mountWithAttribute({
      name: "unknown layout",
      attribute: ["layout", "grid"],
    });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.layout = "horizontal";

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(element.getAttribute("layout")).toBe("horizontal");
    expect(element.error).toBeUndefined();
  });

  it("clears an invalid property value when the property is cleared", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({
      name: "fractional walletCount",
      property: ["walletCount", 1.5],
    });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.walletCount = null;

    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    expect(element.error).toBeUndefined();
  });

  it.each([
    [
      "the property setter",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.onCartRequest = "" as never;
      },
    ],
    [
      "configure()",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.configure({ onCartRequest: "" } as never);
      },
    ],
  ])("rejects an empty-string onCartRequest in cart mode through %s", async (_name, setGetCart) => {
    const adapter = installAdapter();
    const element = document.createElement(tagName);
    element.configure({
      ...baseProperties,
      variantId: undefined,
      cartId: "existing-cart-reference",
    });
    setGetCart(element);
    connect(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(adapter.start).not.toHaveBeenCalled();
    expect(element.onCartRequest).toBeUndefined();
  });

  it.each([
    [
      "the property setter",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.onCartRequest = "" as never;
      },
    ],
    [
      "configure()",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.configure({ onCartRequest: "" } as never);
      },
    ],
  ])(
    "rejects an empty-string onCartRequest as the only input through %s",
    async (_name, setGetCart) => {
      const adapter = installAdapter();
      const element = document.createElement(tagName);
      setGetCart(element);
      connect(element);

      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      expect(adapter.start).not.toHaveBeenCalled();
    },
  );

  it("reports a cart and product variant set by different entry points as mixed", async () => {
    const adapter = installAdapter();
    const element = document.createElement(tagName);
    for (const [name, value] of Object.entries(baseAttributes)) element.setAttribute(name, value);
    element.configure({ cartId: "existing-cart-reference" });
    connect(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(adapter.start).not.toHaveBeenCalled();
  });
});

describe("property reflection", () => {
  it("reflects an invalid number so it stays visible in markup", () => {
    const element = document.createElement(tagName);

    element.walletCount = 1.5;

    expect(element.getAttribute("wallet-count")).toBe("1.5");
    expect(element.walletCount).toBeUndefined();
  });

  it("does not reflect a value an attribute cannot represent", () => {
    const element = document.createElement(tagName);
    element.walletCount = 2;

    (element as unknown as { walletCount: unknown }).walletCount = true;

    expect(element.hasAttribute("wallet-count")).toBe(false);
    expect(element.walletCount).toBeUndefined();
  });

  it("reads a non-string ID as an empty string and a non-function onCartRequest as undefined", () => {
    const element = document.createElement(tagName) as unknown as Record<string, unknown>;

    element.cartId = 123;
    element.onCartRequest = "created-cart-reference";

    expect(element.cartId).toBe("");
    expect(element.onCartRequest).toBeUndefined();
  });

  it("reads the defaults while presentation input is invalid", () => {
    const element = document.createElement(tagName);
    element.setAttribute("wallet-count", "1.5");
    element.setAttribute("layout", "grid");

    expect(element.walletCount).toBeUndefined();
    expect(element.layout).toBe("horizontal");
  });

  it("reads a non-string scalar property as an empty string", () => {
    const element = document.createElement(tagName);
    element.country = "CA";

    (element as unknown as { country: unknown }).country = 124;

    expect(element.country).toBe("");
    expect(element.hasAttribute("country")).toBe(false);
  });
});

describe("no silent coercion", () => {
  it("rejects a fractional walletCount instead of truncating it", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({
      name: "fractional walletCount",
      property: ["walletCount", 3.8],
    });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.getAttribute("wallet-count")).toBe("3.8");
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it("rejects a non-string scalar instead of stringifying it", async () => {
    const adapter = installAdapter();
    const element = mountWithProperty({
      name: "non-string language",
      property: ["language", 124],
    });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.getAttribute("language")).toBeNull();
    expect(adapter.start).not.toHaveBeenCalled();
  });
});
