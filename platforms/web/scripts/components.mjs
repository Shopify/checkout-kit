// The CDN components, the channels each ships on, and whether each is also on npm
// (components.json), and the channel a
// CDN build is for. The deploy workflow sets CHECKOUT_KIT_CDN_CHANNEL; anything else (local
// builds, CI, the npm publish workflow's own CDN build) builds for stable, so a component that
// isn't on stable yet is left out unless a build asks for unstable.
import components from "../components.json" with { type: "json" };

export const CDN_CHANNELS = ["stable", "unstable"];

/** The channel a CDN build is for: CHECKOUT_KIT_CDN_CHANNEL, or `stable` when it's unset. */
export function resolveCdnChannel(value = process.env.CHECKOUT_KIT_CDN_CHANNEL) {
  if (value === undefined || value === "") return "stable";
  if (!CDN_CHANNELS.includes(value)) {
    throw new Error(
      `CHECKOUT_KIT_CDN_CHANNEL must be one of ${CDN_CHANNELS.join(", ")}; got "${value}".`,
    );
  }
  return value;
}

/**
 * Every CDN component, whatever its channels, in build order. Tests pass their own manifest.
 * A CDN-only component may list no channels yet: no build includes it until one is added.
 */
export function allCdnComponents(manifest = components) {
  for (const { name, channels, npm } of manifest) {
    const unknown = channels.filter((channel) => !CDN_CHANNELS.includes(channel));
    if ((channels.length === 0 && npm !== false) || unknown.length > 0) {
      throw new Error(`CDN component ${name} has invalid channels: ${JSON.stringify(channels)}.`);
    }
  }
  for (const { name, npm } of manifest) {
    if (npm !== undefined && typeof npm !== "boolean") {
      throw new Error(`CDN component ${name} has an invalid npm value: ${JSON.stringify(npm)}.`);
    }
  }
  return manifest;
}

/**
 * Whether a component also ships on npm, with its own package subpath. A CDN-only component
 * sets `"npm": false`; every other component is on npm.
 */
export function isOnNpm({ npm }) {
  return npm !== false;
}

/** The CDN components that also ship on npm, in build order. Tests pass their own manifest. */
export function npmComponents(manifest) {
  return allCdnComponents(manifest).filter(isOnNpm);
}

/**
 * Globs for the source directories of CDN-only components, which the npm package's custom
 * elements manifest leaves out, as it leaves out their code. Tests pass their own manifest.
 */
export function cdnOnlySourceGlobs(manifest) {
  return allCdnComponents(manifest)
    .filter((component) => !isOnNpm(component))
    .map(({ name }) => `components/${name}/**`);
}

/** The CDN components that ship on `channel`, in build order. */
export function cdnComponentsFor(channel) {
  return allCdnComponents().filter(({ channels }) => channels.includes(channel));
}
