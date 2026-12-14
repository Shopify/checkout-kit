import type { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";
import type {
  AcceleratedCheckoutError,
  AcceleratedCheckoutRenderEventDetail,
} from "./shopify-accelerated-checkout-buttons.types";

/** Listeners for the element's `render` and `error` events, called with each event's detail. */
export interface WalletEventListeners {
  render?(availability: AcceleratedCheckoutRenderEventDetail["availability"]): void;
  error?(error: AcceleratedCheckoutError): void;
}

/** Adds `render` and `error` listeners that receive the events' details, as a merchant's would. */
export function listenToWallets(
  element: ShopifyAcceleratedCheckoutButtons,
  { render, error }: WalletEventListeners,
): void {
  if (render) element.addEventListener("render", (event) => render(event.detail.availability));
  if (error) element.addEventListener("error", (event) => error(event.detail.error));
}
