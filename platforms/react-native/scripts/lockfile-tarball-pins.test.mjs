import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const lockfile = new URL('../pnpm-lock.yaml', import.meta.url);

// pnpm downloads a pinned tarball URL as written and does not ask the
// configured registry. A relock through a registry mirror writes these pins,
// so installs that must use the mirror reach registry.npmjs.org again.
test('pnpm-lock.yaml pins no registry.npmjs.org tarball URLs', () => {
  const pins = readFileSync(lockfile, 'utf8')
    .split('\n')
    .flatMap((line, index) =>
      /\btarball: https:\/\/registry\.npmjs\.org\//.test(line)
        ? [`pnpm-lock.yaml:${index + 1}: ${line.trim()}`]
        : [],
    );

  assert.deepEqual(
    pins,
    [],
    'Remove the tarball field from each listed resolution and keep its ' +
      'integrity hash. Without the field, pnpm makes the same URL from the ' +
      'configured registry.',
  );
});
