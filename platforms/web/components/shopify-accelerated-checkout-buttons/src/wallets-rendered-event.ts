/**
 * PW's `wallets-rendered` event: its cart and product containers dispatch it once every
 * wallet they tried to show has rendered or failed, including when none could be shown.
 * It fires once per render of the container.
 */
export const WALLETS_RENDERED_EVENT = "wallets-rendered";

/** The wallets PW rendered and the wallets that failed, by PW's wallet config names. */
export interface WalletsRenderedOutcome {
  readonly rendered: unknown;
  readonly failed: unknown;
}

/**
 * Whether this container dispatches `wallets-rendered`. PW's types are private, so this
 * checks for the container method that dispatches it. PW releases before the event lack it.
 */
export function supportsWalletsRenderedEvent(element: HTMLElement): boolean {
  return (
    typeof (element as { dispatchWalletsRenderedEvent?: unknown }).dispatchWalletsRenderedEvent ===
    "function"
  );
}

/**
 * Reports the container's first `wallets-rendered` event. Add it before the container
 * connects: PW dispatches the event as soon as its wallets settle. Returns a no-throw
 * cleanup.
 *
 * PW names the wallets whose button rendered, but a wallet that throws while rendering
 * removes the whole container from its parent, so a report from a container with no parent
 * counts every wallet as failed. PW does not report a later removal.
 */
export function listenForWalletsRendered(
  element: HTMLElement,
  report: (outcome: WalletsRenderedOutcome) => void,
): () => void {
  const listener = (event: Event): void => {
    // The event bubbles; only the container's own report counts.
    if (event.target !== element) return;
    element.removeEventListener(WALLETS_RENDERED_EVENT, listener);
    report(readDetail((event as CustomEvent<unknown>).detail, element.parentNode !== null));
  };
  element.addEventListener(WALLETS_RENDERED_EVENT, listener);
  return () => element.removeEventListener(WALLETS_RENDERED_EVENT, listener);
}

// Malformed lists pass through unchanged, so the adapter's validation rejects them.
function readDetail(detail: unknown, attached: boolean): WalletsRenderedOutcome {
  const { loaded, failed } = (detail ?? {}) as { loaded?: unknown; failed?: unknown };
  const failedNames = Array.isArray(failed)
    ? failed.map((failure) => (failure as { name?: unknown } | null)?.name)
    : failed;
  if (attached) return { rendered: loaded, failed: failedNames };
  return {
    rendered: [],
    failed:
      Array.isArray(loaded) && Array.isArray(failedNames) ? [...loaded, ...failedNames] : loaded,
  };
}
