import {BuyerIdentityMode} from '../auth/types';

export const CONTROL_LINK_HOST = 'e2e';
const SCHEME_SEPARATOR = '://';
const PARSE_ORIGIN_SCHEME = 'https://';
const DECIMAL_DIGITS = /^\d+$/;
const MAX_SIGNED_32_BIT = 2147483647;
const RESET_PARAMETERS: string[] = [];
const CART_PARAMETERS = [
  'variantId',
  'productIndex',
  'quantity',
  'buyerIdentityMode',
];
const SIGN_IN_PARAMETERS = ['email'];
const STAND_IN_PARAMETERS = ['scenario', 'port', 'cart', 'preloadStatus'];
const CLOSE_PARAMETERS: string[] = [];
const CLEAR_PRELOAD_PARAMETERS: string[] = [];
const PRELOADING_PARAMETERS = ['enabled'];
// The scenario and cart go into the stand-in URL unencoded, so they keep to URL-safe names.
const STAND_IN_SCENARIO = /^[A-Za-z0-9,_-]+$/;
const STAND_IN_CART = /^[A-Za-z0-9_-]+$/;
const MIN_STAND_IN_PORT = 1024;
const MAX_STAND_IN_PORT = 65535;
const MIN_PRELOAD_STATUS = 400;
const MAX_PRELOAD_STATUS = 599;
const DEFAULT_STAND_IN_SCENARIO = 'ready';
const DEFAULT_STAND_IN_PORT = 8456;

export type E2EResetCommand = {
  command: 'reset';
};

export type E2ECartCommand = {
  command: 'cart';
  variantId?: string;
  productIndex?: number;
  quantity: number;
  buyerIdentityMode?: BuyerIdentityMode;
};

export type E2ESignInCommand = {
  command: 'signIn';
  email?: string;
};

/** The stand-in checkout page that the E2E runner serves on this machine. */
export type E2EStandInPage = {
  scenario: string;
  port: number;
  /**
   * Stands for the cart the checkout belongs to: a different value is a different checkout URL,
   * as a changed cart is.
   */
  cart?: string;
  /** The HTTP status the stand-in answers a preload request for this URL with. */
  preloadStatus?: number;
};

/** Presents the stand-in checkout. */
export type E2EStandInCommand = {command: 'standIn'} & E2EStandInPage;

/** Passes the URL that `standIn` presents for the same parameters to the kit's preload. */
export type E2EPreloadStandInCommand = {
  command: 'preloadStandIn';
} & E2EStandInPage;

/** Calls the kit's `clearPreload`. */
export type E2EClearPreloadCommand = {
  command: 'clearPreload';
};

/** Turns the sample's own preloading setting on or off, as its settings screen does. */
export type E2EPreloadingCommand = {
  command: 'preloading';
  enabled: boolean;
};

/** Closes the presented checkout from app code, through the kit's `dismiss()`. */
export type E2ECloseCommand = {
  command: 'close';
};

export type E2EControlLink =
  | E2EResetCommand
  | E2ECartCommand
  | E2ESignInCommand
  | E2EStandInCommand
  | E2ECloseCommand
  | E2EPreloadStandInCommand
  | E2EClearPreloadCommand
  | E2EPreloadingCommand;

/**
 * Always loopback: the runner forwards the port to the device, and the link must not be able
 * to point checkout anywhere else.
 */
export function standInURL({
  scenario,
  port,
  cart,
  preloadStatus,
}: E2EStandInPage): string {
  let query = `scenario=${scenario}`;

  if (cart !== undefined) {
    query += `&cart=${cart}`;
  }

  if (preloadStatus !== undefined) {
    query += `&preloadStatus=${preloadStatus}`;
  }

  return `https://localhost:${port}/checkout?${query}`;
}

type Parameters = Map<string, string>;

function isBuyerIdentityMode(value: string): value is BuyerIdentityMode {
  return Object.values(BuyerIdentityMode).includes(value as BuyerIdentityMode);
}

function parameterMap(searchParams: URLSearchParams): Parameters {
  const parameters: Parameters = new Map();

  searchParams.forEach((value, name) => {
    parameters.set(name, value.trim());
  });

  return parameters;
}

function rejectUnknownParameters(
  command: string,
  parameters: Parameters,
  allowed: string[],
): void {
  const unknown = Array.from(parameters.keys())
    .filter(name => !allowed.includes(name))
    .sort();

  if (unknown.length > 0) {
    throw new Error(`Unknown ${command} parameters: ${unknown.join(', ')}`);
  }
}

function parseNonNegativeInteger(value: string): number | undefined {
  if (!DECIMAL_DIGITS.test(value)) {
    return undefined;
  }

  const parsed = Number(value);

  return parsed <= MAX_SIGNED_32_BIT ? parsed : undefined;
}

function parseQuantity(parameters: Parameters): number {
  const parameter = parameters.get('quantity');

  if (parameter === undefined) {
    return 1;
  }

  const quantity = parseNonNegativeInteger(parameter);

  if (quantity === undefined || quantity < 1) {
    throw new Error('quantity must be a positive integer');
  }

  return quantity;
}

function parseBuyerIdentityMode(
  parameters: Parameters,
): BuyerIdentityMode | undefined {
  const parameter = parameters.get('buyerIdentityMode');

  if (parameter === undefined) {
    return undefined;
  }

  if (!isBuyerIdentityMode(parameter)) {
    throw new Error(
      'buyerIdentityMode must be guest, hardcoded, or customerAccount',
    );
  }

  return parameter;
}

function parseCart(parameters: Parameters): E2ECartCommand {
  if (parameters.size === 0) {
    throw new Error('Missing variantId or productIndex');
  }

  const quantity = parseQuantity(parameters);
  const buyerIdentityMode = parseBuyerIdentityMode(parameters);
  const variantId = parameters.get('variantId');
  const productIndexParameter = parameters.get('productIndex');

  if (variantId !== undefined && productIndexParameter !== undefined) {
    throw new Error('Use variantId or productIndex, not both');
  }

  if (variantId !== undefined) {
    if (variantId === '') {
      throw new Error('variantId must not be blank');
    }

    return {command: 'cart', variantId, quantity, buyerIdentityMode};
  }

  if (productIndexParameter === undefined) {
    throw new Error('Missing variantId or productIndex');
  }

  const productIndex = parseNonNegativeInteger(productIndexParameter);

  if (productIndex === undefined) {
    throw new Error('productIndex must be a non-negative integer');
  }

  return {command: 'cart', productIndex, quantity, buyerIdentityMode};
}

function parseSignIn(parameters: Parameters): E2ESignInCommand {
  const email = parameters.get('email');

  if (email === undefined) {
    return {command: 'signIn'};
  }

  if (email === '') {
    throw new Error('email must not be blank');
  }

  return {command: 'signIn', email};
}

function parseStandInPage(parameters: Parameters): E2EStandInPage {
  const scenario = parameters.get('scenario') ?? DEFAULT_STAND_IN_SCENARIO;
  const portParameter = parameters.get('port');
  const port =
    portParameter === undefined
      ? DEFAULT_STAND_IN_PORT
      : parseNonNegativeInteger(portParameter);
  const cart = parameters.get('cart');
  const preloadStatusParameter = parameters.get('preloadStatus');

  if (!STAND_IN_SCENARIO.test(scenario)) {
    throw new Error('scenario must be comma separated letters, digits, - or _');
  }

  if (cart !== undefined && !STAND_IN_CART.test(cart)) {
    throw new Error('cart must be letters, digits, - or _');
  }

  const preloadStatus =
    preloadStatusParameter === undefined
      ? undefined
      : parseNonNegativeInteger(preloadStatusParameter);

  if (
    preloadStatusParameter !== undefined &&
    (preloadStatus === undefined ||
      preloadStatus < MIN_PRELOAD_STATUS ||
      preloadStatus > MAX_PRELOAD_STATUS)
  ) {
    throw new Error('preloadStatus must be an integer from 400 to 599');
  }

  if (
    port === undefined ||
    port < MIN_STAND_IN_PORT ||
    port > MAX_STAND_IN_PORT
  ) {
    throw new Error('port must be an integer from 1024 to 65535');
  }

  return {
    scenario,
    port,
    ...(cart === undefined ? {} : {cart}),
    ...(preloadStatus === undefined ? {} : {preloadStatus}),
  };
}

function parsePreloading(parameters: Parameters): E2EPreloadingCommand {
  switch (parameters.get('enabled')) {
    case 'true':
      return {command: 'preloading', enabled: true};
    case 'false':
      return {command: 'preloading', enabled: false};
    default:
      throw new Error('enabled must be true or false');
  }
}

export function parseControlLink(url: string): E2EControlLink | null {
  const separatorIndex = url.indexOf(SCHEME_SEPARATOR);

  if (separatorIndex < 0) {
    return null;
  }

  const authorityAndPath = url.slice(separatorIndex + SCHEME_SEPARATOR.length);
  let parsedUrl: URL;

  try {
    // React Native's URL host and path parsing only works for http(s) URLs.
    parsedUrl = new URL(`${PARSE_ORIGIN_SCHEME}${authorityAndPath}`);
  } catch {
    return null;
  }

  if (parsedUrl.hostname !== CONTROL_LINK_HOST) {
    return null;
  }

  const parameters = parameterMap(parsedUrl.searchParams);

  switch (parsedUrl.pathname.replace(/^\/+|\/+$/g, '')) {
    case 'reset':
      rejectUnknownParameters('reset', parameters, RESET_PARAMETERS);

      return {command: 'reset'};
    case 'cart':
      rejectUnknownParameters('cart', parameters, CART_PARAMETERS);

      return parseCart(parameters);
    case 'signIn':
      rejectUnknownParameters('signIn', parameters, SIGN_IN_PARAMETERS);

      return parseSignIn(parameters);
    case 'standIn':
      rejectUnknownParameters('standIn', parameters, STAND_IN_PARAMETERS);

      return {command: 'standIn', ...parseStandInPage(parameters)};
    case 'close':
      rejectUnknownParameters('close', parameters, CLOSE_PARAMETERS);

      return {command: 'close'};
    case 'preloadStandIn':
      rejectUnknownParameters(
        'preloadStandIn',
        parameters,
        STAND_IN_PARAMETERS,
      );

      return {command: 'preloadStandIn', ...parseStandInPage(parameters)};
    case 'clearPreload':
      rejectUnknownParameters(
        'clearPreload',
        parameters,
        CLEAR_PRELOAD_PARAMETERS,
      );

      return {command: 'clearPreload'};
    case 'preloading':
      rejectUnknownParameters('preloading', parameters, PRELOADING_PARAMETERS);

      return parsePreloading(parameters);
    default:
      throw new Error('Unsupported e2e command');
  }
}
