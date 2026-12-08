import type {
  CheckoutEventRecord,
  SyntheticCheckoutDriver,
  SyntheticUniversalCheckoutDriver,
  UniversalCheckoutEventRecord,
} from "./types";

declare global {
  interface Window {
    checkoutEvents: CheckoutEventRecord[];
    checkoutWindows: WeakRef<{ closed: boolean }>[];
    checkoutWindowStandIns: { readonly closed: boolean }[];
    popupFocusCalls: number;
    syntheticCheckout: SyntheticCheckoutDriver;
    universalCheckoutEvents: UniversalCheckoutEventRecord[];
    syntheticUniversalCheckout: SyntheticUniversalCheckoutDriver;
  }
}
