import type {
  AcceleratedCheckoutErrorEventDetail,
  AcceleratedCheckoutRenderEventDetail,
} from "./shopify-accelerated-checkout-buttons.types";

export type TypedEventListener<Event> =
  | ((event: Event) => void)
  | {
      handleEvent(event: Event): void;
    };

export class ShopifyAcceleratedCheckoutRenderEvent extends CustomEvent<AcceleratedCheckoutRenderEventDetail> {
  declare type: "render";

  constructor(detail: AcceleratedCheckoutRenderEventDetail) {
    super("render", { detail, bubbles: false, composed: true });
  }
}

export class ShopifyAcceleratedCheckoutErrorEvent extends CustomEvent<AcceleratedCheckoutErrorEventDetail> {
  declare type: "error";

  constructor(detail: AcceleratedCheckoutErrorEventDetail) {
    super("error", { detail, bubbles: false, composed: true });
  }
}

export interface ShopifyAcceleratedCheckoutEventMap {
  render: ShopifyAcceleratedCheckoutRenderEvent;
  error: ShopifyAcceleratedCheckoutErrorEvent;
}
