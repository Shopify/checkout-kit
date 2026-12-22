import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import babel from '@rolldown/plugin-babel';
import {esmExternalRequirePlugin} from 'rolldown/plugins';
import {defineConfig} from 'vite';
import dts from 'vite-plugin-dts';
import manifest from './package.json' with {type: 'json'};

const root = fileURLToPath(new URL('.', import.meta.url));
const privatePackages = Object.entries(manifest.devDependencies)
  .filter(
    ([name, version]) =>
      version === 'workspace:*' && !manifest.bundledDependencies.includes(name),
  )
  .map(([name]) => name);

export default defineConfig(async () => ({
  plugins: [
    {
      // Generate Fabric view configs before Vite strips the spec types. Both
      // outputs then contain executable JS; raw specs ship for native codegen.
      ...(await babel({
        include: /\/internal\/core\/src\/specs\/.*\.ts$/,
        presets: [
          [
            'module:@react-native/babel-preset',
            {disableImportExportTransform: true},
          ],
        ],
      })),
      enforce: 'pre',
    },
    {
      name: 'compat-codegen-view-config-imports',
      enforce: 'pre',
      transform(code, id) {
        if (!/\/internal\/core\/src\/specs\/.*NativeComponent\.ts$/.test(id)) {
          return null;
        }
        // @react-native/codegen 0.89 imports NativeComponentRegistry from
        // 'react-native' (absent on RN 0.77) and ConditionallyIgnoredEventHandlers
        // from 'react-native/unstable-internals-do-not-use' (absent on RN <= 0.88).
        // The Libraries/NativeComponent/* modules resolve across RN 0.77-0.89.
        const rewritten = code
          .replace(
            /\b(?:const|let|var)\s*\{\s*NativeComponentRegistry\s*\}\s*=\s*require\(\s*['"]react-native['"]\s*\);?/,
            "const NativeComponentRegistry = require('react-native/Libraries/NativeComponent/NativeComponentRegistry');",
          )
          .replace(
            /\b(?:const|let|var)\s*\{\s*ConditionallyIgnoredEventHandlers\s*\}\s*=\s*require\(\s*['"]react-native\/unstable-internals-do-not-use['"]\s*\);?/,
            "const {ConditionallyIgnoredEventHandlers} = require('react-native/Libraries/NativeComponent/ViewConfigIgnore');",
          );
        return rewritten === code ? null : {code: rewritten, map: null};
      },
    },
    dts({
      tsconfigPath: resolve(root, 'tsconfig.build.json'),
      rollupTypes: true,
      bundledPackages: privatePackages,
    }),
  ],
  build: {
    outDir: 'lib',
    emptyOutDir: true,
    // Metro applies the app's target and optimization settings afterwards.
    target: 'esnext',
    minify: false,
    sourcemap: true,
    lib: {
      entry: resolve(root, 'src/index.ts'),
      formats: ['es', 'cjs'],
      fileName: format => (format === 'es' ? 'index.js' : 'index.cjs'),
    },
    rolldownOptions: {
      output: {
        // Keep source locations without embedding TypeScript in both maps.
        // Original-source debugging requires the matching sources separately.
        sourcemapExcludeSources: true,
      },
      // Keep Babel's native-runtime requires statically discoverable by Metro
      // in the ESM output, rather than wrapping them in dynamic require helpers.
      plugins: [
        esmExternalRequirePlugin({external: [/^(react|react-native)(\/|$)/]}),
      ],
    },
  },
}));
