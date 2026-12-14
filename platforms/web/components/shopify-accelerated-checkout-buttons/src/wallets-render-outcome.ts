import { listenForWalletsRendered, supportsWalletsRenderedEvent } from "./wallets-rendered-event";
import type { PortableWalletsCartElement } from "./wallets-runtime-loader";

/**
 * The wallets PW rendered and the wallets that failed, by PW's wallet names. The adapter
 * validates both lists and keeps only the wallets Checkout Kit supports.
 */
export interface PortableWalletsRenderOutcome {
  readonly rendered: unknown;
  readonly failed: unknown;
}

export interface PortableWalletsRenderOutcomeRequest {
  /** PW's cart container, before its handlers and data source are set and before it mounts. */
  readonly element: PortableWalletsCartElement;
  /** The `wallet-configs` the container renders. */
  readonly walletConfigs: ReadonlyArray<unknown>;
  /** Aborts when the session stops; the adapter stops waiting then. */
  readonly signal: AbortSignal;
}

/**
 * Settles with PW's render outcome for one cart container. It runs before the container
 * mounts, so a listener or handler it installs sees PW's earliest report. This is the only
 * code that knows how PW reports a render: the adapter, session and element read the
 * outcome it returns.
 */
export type PortableWalletsRenderOutcomeReader = (
  request: PortableWalletsRenderOutcomeRequest,
) => Promise<PortableWalletsRenderOutcome>;

/**
 * The adapter's default reader: PW's `wallets-rendered` report when the container dispatches
 * it, otherwise `assumeConfiguredWalletsRendered`.
 *
 * PW's report has no deadline. PW settles every wallet it shows, but a wallet SDK or render
 * that never finishes keeps the element loading until the session stops.
 */
export const readPortableWalletsRenderOutcome: PortableWalletsRenderOutcomeReader = (request) => {
  if (!supportsWalletsRenderedEvent(request.element))
    return assumeConfiguredWalletsRendered(request);

  return new Promise((resolve) => {
    const stop = listenForWalletsRendered(request.element, (outcome) => {
      request.signal.removeEventListener("abort", stop);
      resolve(outcome);
    });
    // The adapter stops waiting on abort; this only removes the listener.
    request.signal.addEventListener("abort", stop, { once: true });
  });
};

/**
 * TODO: STOPGAP for PW builds without `wallets-rendered`. PW's production bundle dispatches it, so this covers only older
 * builds bundled through `CHECKOUT_KIT_PORTABLE_WALLETS_URL`. Delete it once PW's unreleased
 * branches have caught up.
 *
 * Those builds report no render outcome Checkout Kit can read. Their cart container
 * settles each wallet internally, and when no wallet is eligible it appends nothing and
 * signals nothing. This reader counts every configured wallet as rendered and none as
 * failed, so:
 * - `ready` means PW's container mounted, not that a wallet rendered. The element reports
 *   `ready` even when no wallet renders in this browser.
 * - `no_wallet` is reported only when the bootstrap configures no supported wallet.
 * - A PW error after that `ready` is an interaction error, not a setup error. One PW raises
 *   synchronously while its container mounts, before the session is ready, is dropped.
 */
export const assumeConfiguredWalletsRendered: PortableWalletsRenderOutcomeReader = async ({
  walletConfigs,
}) => ({ rendered: configuredWalletNames(walletConfigs), failed: [] });

function configuredWalletNames(walletConfigs: ReadonlyArray<unknown>): ReadonlyArray<string> {
  return walletConfigs.flatMap((config) => {
    const name = (config as { readonly name?: unknown } | null)?.name;
    return typeof name === "string" && name.length > 0 ? [name] : [];
  });
}
