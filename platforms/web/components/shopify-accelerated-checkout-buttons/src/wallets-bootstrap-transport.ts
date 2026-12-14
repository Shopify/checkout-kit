import type { WalletBootstrapTransport } from "./wallets-bootstrap-client";
import { parseWalletBootstrapResponse } from "./wallets-bootstrap-response";

const BOOTSTRAP_PATH = "/api/v1/wallets/bootstrap";
const STORE_ACCESS_TOKEN_HEADER = "X-Shopify-Storefront-Access-Token";

/**
 * POSTs the bootstrap request to the store and validates its response. The store domain
 * picks the URL and the storefront token is sent as a header, never in the body.
 *
 * Every failure here reaches the element as `bootstrap_transport_failed`, so none of
 * them may carry the token or the response.
 */
export const fetchWalletBootstrap: WalletBootstrapTransport = async (request) => {
  const { signal, storeDomain, storefrontAccessToken, ...body } = request;

  const response = await fetch(`${storeOrigin(storeDomain)}${BOOTSTRAP_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [STORE_ACCESS_TOKEN_HEADER]: storefrontAccessToken,
    },
    // The body carries a logged-in buyer's `customerAccessToken`, as the bootstrap endpoint expects.
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`The wallet bootstrap failed with status ${response.status}.`);
  return parseWalletBootstrapResponse(await response.json());
};

/**
 * The token goes to this origin, so accept a bare host name, with or without a port, only:
 * a value such as `example.com/path` or `user@example.com` would send it somewhere else.
 * Anything beyond the host makes the parsed host differ from the value, so it is refused.
 */
function storeOrigin(storeDomain: string): string {
  let url: URL;
  try {
    url = new URL(`https://${storeDomain}`);
  } catch {
    throw new Error("The store domain is invalid.");
  }
  // `URL` drops the default port from `host`, so accept an explicit `:443` as the same host.
  const given = storeDomain.toLowerCase();
  if (url.hostname === "" || (given !== url.host && given !== `${url.host}:443`)) {
    throw new Error("The store domain is invalid.");
  }
  return url.origin;
}
