// Custom Elements Manifest analyzer config.
// Produces `dist/custom-elements.json`, which IDEs (VS Code, JetBrains) and
// Storybook consume to provide HTML attribute autocompletion and docs.
//
// Docs: https://custom-elements-manifest.open-wc.org/analyzer/getting-started/

import {cdnOnlySourceGlobs} from './scripts/components.mjs';

// Each component's `register.ts` defines its element through the class's static
// `register()` rather than a literal `customElements.define()` call, which the
// analyzer can't follow. Re-create the definition export from the component's
// `@tagname`, so tools still map the tag to its class.
function componentDefinitions() {
  return {
    name: 'checkout-kit:component-definitions',
    packageLinkPhase({customElementsManifest}) {
      const {modules} = customElementsManifest;
      // A stable module order, by path, whatever order the analyzer found the files in.
      modules.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      for (const module of modules) {
        const component = module.path.match(/^components\/([^/]+)\/src\/register\.ts$/)?.[1];
        if (!component) continue;
        const path = `components/${component}/src/${component}.ts`;
        const element = modules
          .find((candidate) => candidate.path === path)
          ?.declarations?.find((declaration) => declaration.customElement && declaration.tagName);
        if (!element) {
          throw new Error(`${module.path}: expected a custom element class with @tagname in ${path}`);
        }
        module.exports = [
          ...(module.exports ?? []).filter(({kind}) => kind !== 'custom-element-definition'),
          {
            kind: 'custom-element-definition',
            name: element.tagName,
            declaration: {name: element.name, module: `/${path.replace(/\.ts$/, '')}`},
          },
        ];
      }
      for (const module of modules) {
        for (const declaration of module.declarations ?? []) {
          // Elements extend Kit's server-safe stand-in for `HTMLElement`, an internal module
          // that isn't published; to consumers they are plain `HTMLElement` subclasses.
          if (declaration.superclass?.name === 'HTMLElementBase') {
            declaration.superclass = {name: 'HTMLElement'};
          }
          // TypeScript `this` parameters are type annotations, not arguments.
          for (const member of declaration.members ?? []) {
            if (member.parameters) {
              member.parameters = member.parameters.filter(({name}) => name !== 'this');
            }
          }
        }
      }
    },
  };
}

export default {
  globs: ['components/*/src/**/*.ts'],
  // A CDN-only component isn't in the npm package, so its manifest leaves it out too.
  exclude: ['**/*.test.ts', '**/experiments/**', ...cdnOnlySourceGlobs()],
  outdir: 'dist',
  packagejson: true,
  plugins: [componentDefinitions()],
};
