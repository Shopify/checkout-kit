/** Abort helpers shared by the bootstrap client, the adapter, the session and the data source. */

/** Checks the shape, not `instanceof`: a signal from another realm or a polyfill still counts. */
export function isAbortSignal(value: unknown): value is AbortSignal {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AbortSignal>;
  return (
    typeof candidate.aborted === "boolean" &&
    typeof candidate.addEventListener === "function" &&
    typeof candidate.removeEventListener === "function"
  );
}

/**
 * Whether `error` is named `AbortError`. Checks the name, not `instanceof DOMException`, so a
 * plain `Error` named so, or one from another realm, counts too.
 */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly name?: unknown }).name === "AbortError"
  );
}

export function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

export function combineAbortSignals(
  attempt: AbortSignal,
  session: AbortSignal,
): { signal: AbortSignal; cleanup(): void } {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  const sources = [attempt, session];
  for (const source of sources) {
    if (source.aborted) abort();
    else source.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const source of sources) source.removeEventListener("abort", abort);
    },
  };
}

/** Rejects with `abortError()` when `signal` aborts first; `onLateResolve` gets a value that arrives after. */
export function raceAbort<T>(
  signal: AbortSignal,
  promise: Promise<T>,
  onLateResolve?: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(abortError());
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        if (signal.aborted) return onLateResolve?.(value);
        resolve(value);
        return undefined;
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        if (!signal.aborted) reject(error);
      },
    );
  });
}
