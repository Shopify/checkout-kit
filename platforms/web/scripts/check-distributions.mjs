// Checks the built npm and CDN distributions against components.json. `pnpm verify` runs it
// on the real build (scripts/package.test.ts); its unit tests use synthetic fixtures.
import { isOnNpm } from "./components.mjs";

/**
 * The problems found, as messages; an empty list passes.
 *
 * - A component on npm has its package subpath (`./<name>`) and its `<name>.js` entry.
 * - A CDN-only component has neither, and no npm file mentions its tag, so no deep import can
 *   reach its code.
 * - The CDN build has a chunk directory (`assets/<name>/`) and a loader entry for exactly the
 *   components that ship on its channel, and none for a component the manifest doesn't list.
 *
 * @param {{
 *   components: ReadonlyArray<{ name: string; channels: string[]; npm?: boolean }>;
 *   channel: string;
 *   exports: ReadonlyArray<string>;
 *   npmFiles: ReadonlyMap<string, string>;
 *   cdnFiles: ReadonlyArray<string>;
 *   loaderComponents: ReadonlyArray<string>;
 * }} distributions `npmFiles` maps each `dist/` path to its text; `cdnFiles` lists the
 * `dist-cdn/` paths; `loaderComponents` is the built loader's `supportedComponents`.
 * @returns {string[]}
 */
export function distributionProblems({
  components,
  channel,
  exports,
  npmFiles,
  cdnFiles,
  loaderComponents,
}) {
  const problems = [];
  for (const component of components) {
    const { name } = component;
    const subpath = `./${name}`;
    const entry = `${name}.js`;
    if (isOnNpm(component)) {
      if (!exports.includes(subpath))
        problems.push(`${name} is on npm but has no ${subpath} export.`);
      if (!npmFiles.has(entry)) problems.push(`${name} is on npm but dist/ has no ${entry}.`);
    } else {
      if (exports.includes(subpath))
        problems.push(`${name} is CDN-only but has a ${subpath} export.`);
      for (const [path, text] of npmFiles) {
        if (path === entry || text.includes(name)) {
          problems.push(`${name} is CDN-only but dist/${path} contains it.`);
        }
      }
    }

    const built = cdnFiles.some((path) => path.startsWith(`assets/${name}/`));
    const loaded = loaderComponents.includes(name);
    if (component.channels.includes(channel)) {
      if (!built)
        problems.push(`${name} ships on ${channel} but dist-cdn/ has no assets/${name}/.`);
      if (!loaded) problems.push(`${name} ships on ${channel} but the CDN loader doesn't list it.`);
    } else {
      if (built)
        problems.push(`${name} doesn't ship on ${channel} but dist-cdn/ has assets/${name}/.`);
      if (loaded) problems.push(`${name} doesn't ship on ${channel} but the CDN loader lists it.`);
    }
  }

  // A component the manifest doesn't list at all, which the loop above can't see.
  const listed = new Set(components.map(({ name }) => name));
  for (const name of loaderComponents) {
    if (!listed.has(name))
      problems.push(`The CDN loader lists ${name}, which components.json doesn't.`);
  }
  const chunkDirectories = new Set(
    cdnFiles.filter((path) => /^assets\/[^/]+\//.test(path)).map((path) => path.split("/")[1]),
  );
  for (const name of chunkDirectories) {
    if (!listed.has(name))
      problems.push(`dist-cdn/ has assets/${name}/, which components.json doesn't list.`);
  }
  return problems;
}
