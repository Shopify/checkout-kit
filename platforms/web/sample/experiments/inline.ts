export function installInlinePreview(
  target: HTMLSelectElement,
  checkout: HTMLElement & { close(): void },
  container: HTMLElement,
): void {
  const option = document.createElement("option");
  option.textContent = "inline (experimental)";
  option.value = "inline";
  target.add(option);

  const preview = document.createElement("section");
  preview.setAttribute("data-experimental-inline-preview", "");
  preview.setAttribute("aria-label", "Inline checkout preview");
  preview.style.cssText = "flex: none; padding: 16px; min-width: 0;";
  const style = document.createElement("style");
  style.textContent = `
    [data-experimental-inline-host] { overflow-y: auto; }
    [data-experimental-inline-host] > shopify-checkout { flex: none; margin: 0 16px 16px; }
    [data-experimental-inline-host] > .workspace {
      flex: none;
      height: auto;
      overflow: visible;
    }
    [data-experimental-inline-host] .product-scroll {
      flex: none;
      max-height: 50dvh;
    }
  `;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close checkout";
  close.addEventListener("click", () => checkout.close());
  // Keep the checkout visible for its popup and blocked-launch dialogs.
  preview.append(style, close);
  container.append(preview, checkout);

  const update = () => {
    preview.hidden = checkout.getAttribute("target") !== "inline";
    container.toggleAttribute("data-experimental-inline-host", !preview.hidden);
  };
  // Initial settings are restored after installation. Observe the actual component
  // target so restored settings and programmatic changes agree with the preview.
  const observer = new MutationObserver(update);
  observer.observe(checkout, { attributes: true, attributeFilter: ["target"] });
  target.addEventListener("change", update);
  update();
}
