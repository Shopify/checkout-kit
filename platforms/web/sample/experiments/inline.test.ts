import { afterEach, expect, it, vi } from "vitest";
import { installInlinePreview } from "./inline";

afterEach(() => {
  document.body.innerHTML = "";
});

it("adds inline without changing the target and mounts the checkout in a visible preview", async () => {
  document.body.innerHTML = '<select><option value="popup">Popup</option></select><main></main>';
  const target = document.querySelector("select")!;
  const container = document.querySelector("main")!;
  const checkout = Object.assign(document.createElement("div"), { close: vi.fn() });
  installInlinePreview(target, checkout, container);
  const preview = container.querySelector("section")!;
  expect(target.value).toBe("popup");
  expect(target.options[1]?.textContent).toBe("inline (experimental)");
  expect(preview.hidden).toBe(true);
  expect(checkout.parentElement).toBe(container);
  checkout.setAttribute("target", "inline");
  await vi.waitFor(() => expect(preview.hidden).toBe(false));
  preview.querySelector("button")!.click();
  expect(checkout.close).toHaveBeenCalledOnce();
  checkout.setAttribute("target", "popup");
  await vi.waitFor(() => expect(preview.hidden).toBe(true));
});
