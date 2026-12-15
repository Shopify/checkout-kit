import lightDomStylesText from "./wallets-light-dom.css?inline";

/** The `id` of the `<style>` that holds the styles for the wallets in the light DOM. */
export const LIGHT_DOM_STYLES_ID = "shopify-accelerated-checkout-buttons-styles";

/**
 * Adds the styles for the wallets in the element's light DOM, such as Portable Wallets' More
 * payment options link, once per document. Like the stylesheet Online Store pages load for the
 * wallets, they go in the head, first, so the page's own rules win over them at equal
 * specificity. The element's light DOM stays as it was: the adapter replaces the mount's children,
 * and pages can count the element's.
 */
export function addLightDomStyles(document: Document): void {
  if (document.getElementById(LIGHT_DOM_STYLES_ID)) return;
  const style = document.createElement("style");
  style.id = LIGHT_DOM_STYLES_ID;
  style.textContent = lightDomStylesText;
  (document.head ?? document.documentElement).prepend(style);
}
