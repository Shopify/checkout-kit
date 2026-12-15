const experiments = ["INLINE"] as const;
type Experiment = (typeof experiments)[number];

// Only preview and test configurations opt in. Every registered flag defaults to false.
export function experimentDefines(enabled: readonly Experiment[] = []): Record<string, string> {
  return Object.fromEntries(
    experiments.map((name) => [`__CHECKOUT_EXPERIMENT_${name}__`, String(enabled.includes(name))]),
  );
}
