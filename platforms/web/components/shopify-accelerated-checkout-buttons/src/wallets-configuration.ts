import type {
  BuyNowInputsSnapshot,
  CartIdentifier,
  CartInputsSnapshot,
  GetCart,
  AcceleratedCheckoutErrorCode,
  AcceleratedCheckoutLayout,
  WalletStoreContext,
} from "./shopify-accelerated-checkout-buttons.types";

/**
 * Sensitive tokens for the wallet bootstrap request. They stay off the inputs
 * snapshot, so the merchant's `onCartRequest` never receives them.
 */
export interface WalletCredentials {
  /** Required: the element reports `configuration_invalid` without it. */
  readonly storefrontAccessToken: string;
  /** Set only while a buyer is logged in. */
  readonly customerAccessToken?: string;
}

interface CommonResolvedWalletConfiguration {
  readonly credentials: Readonly<WalletCredentials>;
  /** `undefined` shows every wallet; `0` shows none. Buy now resolves unset to 1. */
  readonly walletCount: number | undefined;
  readonly layout: AcceleratedCheckoutLayout;
  /** Applied to the running buttons in place, so it is not part of `sameWalletConfiguration`. */
  readonly disabled: boolean;
}

export type ResolvedWalletConfiguration =
  | (CommonResolvedWalletConfiguration & {
      readonly mode: "cart";
      readonly inputs: CartInputsSnapshot;
      readonly getCart?: undefined;
      /** Cart mode never shows the link, so it ignores the input. */
      readonly hideMorePaymentOptions?: undefined;
    })
  | (CommonResolvedWalletConfiguration & {
      readonly mode: "buy_now";
      readonly inputs: BuyNowInputsSnapshot;
      readonly getCart: GetCart;
      /** Whether to hide the "More payment options" link Buy now shows by default. */
      readonly hideMorePaymentOptions: boolean;
    });

export type WalletConfigurationErrorCode = Extract<
  AcceleratedCheckoutErrorCode,
  "configuration_invalid"
>;

/**
 * The group of input that made a configuration invalid. `cart` is the cart or Buy now input,
 * `context` the store context, `credentials` the access tokens, and `presentation` the wallet
 * count, layout, `disabled` and `hideMorePaymentOptions`. When several groups are invalid, the
 * first in this order is named.
 */
export type WalletConfigurationInputGroup = "cart" | "context" | "credentials" | "presentation";

export type WalletConfigurationState =
  | { readonly status: "incomplete" }
  | {
      readonly status: "invalid";
      readonly code: WalletConfigurationErrorCode;
      readonly input: WalletConfigurationInputGroup;
      /**
       * For the merchant's log: each problem found, naming the input as its attribute (or its
       * property, for one without an attribute). Never a value: some inputs are tokens.
       */
      readonly problems: ReadonlyArray<string>;
    }
  | {
      readonly status: "ready";
      readonly configuration: ResolvedWalletConfiguration;
    };

/**
 * The element's current input. Reflected inputs arrive as their attribute string, so
 * properties and `configure()` patches reach here as text; a property value the element's
 * setter can't reflect, such as a non-string ID or `walletCount = "2"`, arrives as
 * `INVALID_INPUT`. Only `customerAccessToken` and `getCart` arrive as raw property values. `undefined`
 * means unset, and so does an empty string except for `getCart`.
 */
export interface WalletConfigurationInput {
  readonly storeDomain?: unknown;
  readonly country?: unknown;
  readonly language?: unknown;
  readonly storefrontAccessToken?: unknown;
  readonly customerAccessToken?: unknown;
  readonly cartId?: unknown;
  readonly variantId?: unknown;
  readonly sellingPlanId?: unknown;
  readonly walletCount?: unknown;
  readonly layout?: unknown;
  /** The `disabled` attribute's presence, or `INVALID_INPUT` for a non-boolean property value. */
  readonly disabled?: unknown;
  /** The `hide-more-payment-options` attribute's presence, or `INVALID_INPUT`, as for `disabled`. */
  readonly hideMorePaymentOptions?: unknown;
  readonly getCart?: unknown;
}

/** Marks a value no parser accepts, such as a property value that cannot be reflected. */
export const INVALID_INPUT: unique symbol = Symbol("invalid wallet configuration input");
type Invalid = typeof INVALID_INPUT;

// What each optional input reads while it is unset, and what its getter reads while it is invalid.
export const DEFAULT_WALLET_LAYOUT: AcceleratedCheckoutLayout = "horizontal";

// Each parser treats `undefined` and an empty string as unset.

/** Store context and the cart or Buy now identifiers. Unset reads `undefined`. */
export function parseIdentifier(value: unknown): string | undefined | Invalid {
  if (isUnset(value)) return undefined;
  return typeof value === "string" && value.trim() === value ? value : INVALID_INPUT;
}

// Only the type is checkable at runtime; the merchant owns the function's contract.
export function parseGetCart(value: unknown): GetCart | undefined | Invalid {
  // A property only, so an empty string is not unset.
  if (value === undefined) return undefined;
  return isGetCart(value) ? value : INVALID_INPUT;
}

/**
 * Unset shows every wallet, in both modes, and zero shows none. Anything but a non-negative
 * integer is invalid.
 * Attributes use decimal digits; properties use numbers.
 */
export function parseWalletCount(value: unknown): number | undefined | Invalid {
  if (isUnset(value)) return undefined;
  const count = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? count
    : INVALID_INPUT;
}

/** `disabled` and `hideMorePaymentOptions`: present means `true`, as for an HTML boolean attribute. */
export function parseBooleanInput(value: unknown): boolean | Invalid {
  if (value === undefined) return false;
  return typeof value === "boolean" ? value : INVALID_INPUT;
}

export function parseWalletLayout(value: unknown): AcceleratedCheckoutLayout | Invalid {
  if (isUnset(value)) return DEFAULT_WALLET_LAYOUT;
  return value === "horizontal" || value === "vertical" ? value : INVALID_INPUT;
}

/** Cart mode's input: the existing cart. */
type CartModeInput = { readonly mode: "cart"; readonly cartId: CartIdentifier };

/** Buy now's input: the selected variant and selling plan, and what creates the cart. */
type BuyNowModeInput = {
  readonly mode: "buy_now";
  readonly variantId: string;
  readonly sellingPlanId: string | undefined;
  readonly getCart: GetCart;
};

/**
 * Cart and Buy now problems are reported before setup problems, because fixing them can change
 * which mode, and therefore which setup, the merchant intended. Setup problems follow in the
 * order of `WalletConfigurationInputGroup`.
 */
export function resolveWalletConfiguration(
  input: WalletConfigurationInput,
): WalletConfigurationState {
  const walletCount = parseWalletCount(input.walletCount);
  const layout = parseWalletLayout(input.layout);
  const disabled = parseBooleanInput(input.disabled);
  // Validated in cart mode too, which ignores it, so a malformed value is reported either way.
  const hideMorePaymentOptions = parseBooleanInput(input.hideMorePaymentOptions);
  const presentationInvalid =
    walletCount === INVALID_INPUT ||
    layout === INVALID_INPUT ||
    disabled === INVALID_INPUT ||
    hideMorePaymentOptions === INVALID_INPUT;
  const presentationProblems = [
    ...(walletCount === INVALID_INPUT ? ["wallet-count is invalid"] : []),
    ...(layout === INVALID_INPUT ? ["layout is invalid"] : []),
    ...(disabled === INVALID_INPUT ? ["disabled is invalid"] : []),
    ...(hideMorePaymentOptions === INVALID_INPUT ? ["hide-more-payment-options is invalid"] : []),
  ];

  // Presentation inputs and credentials alone do not start configuration, but are still
  // validated, so a malformed value is reported as soon as it is set.
  if (!configurationStarted(input)) {
    const credentialProblems = malformedCredentials(input);
    if (credentialProblems.length > 0) return invalid("credentials", credentialProblems);
    return presentationInvalid
      ? invalid("presentation", presentationProblems)
      : { status: "incomplete" };
  }

  // Every problem is listed, so the merchant can fix them together; the first group names the
  // error.
  const modeProblems: string[] = [];
  const contextProblems: string[] = [];
  const credentialProblems: string[] = [];
  const modeInput = readModeInput(input, modeProblems);
  const storeContext = readStoreContext(input, contextProblems);
  const credentials = readCredentials(input, credentialProblems);
  const problems = [
    ...modeProblems,
    ...contextProblems,
    ...credentialProblems,
    ...presentationProblems,
  ];
  if (modeInput === INVALID_INPUT) return invalid("cart", problems);
  if (storeContext === INVALID_INPUT) return invalid("context", problems);
  if (credentials === INVALID_INPUT) return invalid("credentials", problems);
  if (presentationInvalid) return invalid("presentation", problems);

  const common = { credentials, walletCount, layout, disabled: disabled === true };
  if (modeInput.mode === "cart") {
    return {
      status: "ready",
      configuration: Object.freeze({
        mode: "cart",
        inputs: Object.freeze({
          ...storeContext,
          cartId: modeInput.cartId,
          variantId: undefined,
          sellingPlanId: undefined,
        }),
        ...common,
      }),
    };
  }

  return {
    status: "ready",
    configuration: Object.freeze({
      mode: "buy_now",
      inputs: Object.freeze({
        ...storeContext,
        cartId: undefined,
        variantId: modeInput.variantId,
        sellingPlanId: modeInput.sellingPlanId,
      }),
      ...common,
      getCart: modeInput.getCart,
      hideMorePaymentOptions: hideMorePaymentOptions === true,
    }),
  };
}

// Credentials set to a value no parser accepts. Unset credentials are not malformed.
function malformedCredentials(input: WalletConfigurationInput): string[] {
  return [
    ...(parseIdentifier(input.storefrontAccessToken) === INVALID_INPUT
      ? ["storefront-access-token is invalid"]
      : []),
    ...(parseIdentifier(input.customerAccessToken) === INVALID_INPUT
      ? ["customerAccessToken is invalid"]
      : []),
  ];
}

/** "is missing" for an unset required input, "is invalid" for a value no parser accepts. */
function requiredProblem(name: string, value: unknown): string | undefined {
  if (value === INVALID_INPUT) return `${name} is invalid`;
  return value === undefined ? `${name} is missing` : undefined;
}

function configurationStarted(input: WalletConfigurationInput): boolean {
  return (
    input.getCart !== undefined ||
    [
      input.storeDomain,
      input.country,
      input.language,
      input.cartId,
      input.variantId,
      input.sellingPlanId,
    ].some((value) => !isUnset(value))
  );
}

function readModeInput(
  input: WalletConfigurationInput,
  problems: string[],
): CartModeInput | BuyNowModeInput | Invalid {
  const cartId = parseIdentifier(input.cartId);
  const variantId = parseIdentifier(input.variantId);
  const sellingPlanId = parseIdentifier(input.sellingPlanId);
  const getCart = parseGetCart(input.getCart);
  if (
    cartId === INVALID_INPUT ||
    variantId === INVALID_INPUT ||
    sellingPlanId === INVALID_INPUT ||
    getCart === INVALID_INPUT
  ) {
    if (cartId === INVALID_INPUT) problems.push("cart-id is invalid");
    if (variantId === INVALID_INPUT) problems.push("variant-id is invalid");
    if (sellingPlanId === INVALID_INPUT) problems.push("selling-plan-id is invalid");
    if (getCart === INVALID_INPUT) problems.push("onCartRequest isn't a function");
    return INVALID_INPUT;
  }
  if (cartId !== undefined) {
    // Cart and Buy now inputs are mutually exclusive.
    const buyNow = variantId !== undefined || sellingPlanId !== undefined || getCart !== undefined;
    if (!buyNow) return { mode: "cart", cartId };
    problems.push("cart-id can't be combined with variant-id, selling-plan-id or onCartRequest");
    return INVALID_INPUT;
  }
  if (variantId === undefined || getCart === undefined) {
    problems.push(
      variantId === undefined && getCart === undefined
        ? "set cart-id for a cart, or variant-id and onCartRequest for Buy now"
        : `${variantId === undefined ? "variant-id" : "onCartRequest"} is missing for Buy now`,
    );
    return INVALID_INPUT;
  }
  return { mode: "buy_now", variantId, sellingPlanId, getCart };
}

function readStoreContext(
  input: WalletConfigurationInput,
  problems: string[],
): WalletStoreContext | Invalid {
  // Store context is required, so unset is as invalid as a bad value. There's no currency input:
  // the bootstrap uses the currency of `country`'s market.
  const storeDomain = parseIdentifier(input.storeDomain);
  const country = parseIdentifier(input.country);
  const language = parseIdentifier(input.language);
  for (const [name, value] of [
    ["store-domain", storeDomain],
    ["country", country],
    ["language", language],
  ] as const) {
    const problem = requiredProblem(name, value);
    if (problem) problems.push(problem);
  }
  return typeof storeDomain === "string" &&
    typeof country === "string" &&
    typeof language === "string"
    ? { storeDomain, country, language }
    : INVALID_INPUT;
}

function readCredentials(
  input: WalletConfigurationInput,
  problems: string[],
): Readonly<WalletCredentials> | Invalid {
  // The storefront token is required like the store context: the bootstrap and PW's own
  // Storefront API client both need it. The customer token is set only for a logged-in buyer.
  const storefrontAccessToken = parseIdentifier(input.storefrontAccessToken);
  const customerAccessToken = parseIdentifier(input.customerAccessToken);
  const storefrontProblem = requiredProblem("storefront-access-token", storefrontAccessToken);
  if (storefrontProblem) problems.push(storefrontProblem);
  if (customerAccessToken === INVALID_INPUT) problems.push("customerAccessToken is invalid");
  if (typeof storefrontAccessToken !== "string" || customerAccessToken === INVALID_INPUT) {
    return INVALID_INPUT;
  }
  return Object.freeze({
    storefrontAccessToken,
    ...(customerAccessToken === undefined ? {} : { customerAccessToken }),
  });
}

function invalid(
  input: WalletConfigurationInputGroup,
  problems: ReadonlyArray<string>,
): WalletConfigurationState {
  return {
    status: "invalid",
    code: "configuration_invalid",
    input,
    problems: Object.freeze([...problems]),
  };
}

export function sameWalletConfiguration(
  left: ResolvedWalletConfiguration,
  right: ResolvedWalletConfiguration,
): boolean {
  return (
    sameWalletSetup(left, right) &&
    left.inputs.variantId === right.inputs.variantId &&
    left.inputs.sellingPlanId === right.inputs.sellingPlanId
  );
}

/**
 * Whether two Buy now configurations differ at most in their variant or selling plan, which the
 * running buttons can take in place when the variant belongs to the same product.
 */
export function onlyBuyNowVariantOrPlanChanged(
  left: ResolvedWalletConfiguration,
  right: ResolvedWalletConfiguration,
): boolean {
  return left.mode === "buy_now" && sameWalletSetup(left, right);
}

// Everything but the Buy now variant and selling plan.
function sameWalletSetup(
  left: ResolvedWalletConfiguration,
  right: ResolvedWalletConfiguration,
): boolean {
  const leftInputs = left.inputs;
  const rightInputs = right.inputs;

  return (
    left.mode === right.mode &&
    leftInputs.storeDomain === rightInputs.storeDomain &&
    leftInputs.country === rightInputs.country &&
    leftInputs.language === rightInputs.language &&
    left.credentials.storefrontAccessToken === right.credentials.storefrontAccessToken &&
    left.credentials.customerAccessToken === right.credentials.customerAccessToken &&
    leftInputs.cartId === rightInputs.cartId &&
    left.walletCount === right.walletCount &&
    left.layout === right.layout &&
    // `disabled` is left out: the element applies it to the running buttons in place.
    left.getCart === right.getCart &&
    // PW reads `more-payment-options` only when it renders, so a change needs new buttons.
    left.hideMorePaymentOptions === right.hideMorePaymentOptions
  );
}

function isUnset(value: unknown): boolean {
  return value === undefined || value === "";
}

function isGetCart(value: unknown): value is GetCart {
  return typeof value === "function";
}
