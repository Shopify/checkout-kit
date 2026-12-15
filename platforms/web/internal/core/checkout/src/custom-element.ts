/**
 * The base class for Checkout Kit elements. Server rendering has no DOM, so this is a
 * stand-in there: modules that define elements stay safe to import, and elements are only
 * constructed in a browser.
 */
export const HTMLElementBase: typeof HTMLElement =
  globalThis.HTMLElement ?? (Object as unknown as typeof HTMLElement);

/**
 * Defines `element` as `name` in `registry`, and returns the class registered for `name`.
 *
 * Registering a name `element` (or a subclass of it) already owns returns that class. A
 * registry accepts each constructor only once, so a name other than `defaultName` gets its
 * own subclass.
 *
 * @throws {Error} If another element already owns `name`.
 */
export function registerCustomElement<T extends CustomElementConstructor>(
  element: T,
  name: string,
  defaultName: string,
  registry: CustomElementRegistry,
): T {
  const existing = registry.get(name);
  if (existing !== undefined) {
    if (existing === element || existing.prototype instanceof element) return existing as T;
    throw new Error(`Cannot register <${name}>: another element already uses that name.`);
  }
  const defined = name === defaultName ? element : class extends element {};
  registry.define(name, defined);
  return defined;
}

/**
 * Applies the properties a page set on `element` before its class was defined.
 *
 * A page can set a property before the element is defined, for example from a framework that
 * renders before Checkout Kit's module loads, or on an element in a `<template>`. The value then
 * sits on the element itself and hides the class's setter, so the element never sees it. Call
 * this with the element's writable properties: each one set early is removed from the element and
 * set again through its setter, in the order given.
 *
 * Call it after construction, so a subclass's fields exist when its setters run: in
 * `connectedCallback()`, which an upgrade calls before page code can use the element, and in a
 * microtask from the constructor, for an element that isn't connected. A second call finds nothing
 * left to apply. Declare public callbacks with `declare`: a class field would replace a value set
 * before the element was defined.
 */
export function upgradeProperties<T extends object>(
  element: T,
  names: ReadonlyArray<keyof T & string>,
): void {
  for (const name of names) {
    if (!Object.hasOwn(element, name)) continue;
    const value: unknown = Reflect.get(element, name);
    Reflect.deleteProperty(element, name);
    Reflect.set(element, name, value);
  }
}
