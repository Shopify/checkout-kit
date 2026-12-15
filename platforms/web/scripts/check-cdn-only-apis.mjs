// Checks each CDN-only component's API against its approved `api/` contract. The SDK's own API
// check reads the npm build, which leaves CDN-only components out, so each keeps its approved
// declarations in `components/<name>/api/` and builds them for this check (`components/<name>/dist/`,
// which nothing ships). Same rules as check-api.mjs: it never writes the approved files.
//
// With `--package-tests`, as `pnpm verify` runs it, it also runs each component's tests of that
// build (its `vitest.package.config.ts`), as the SDK's package tests check the SDK's.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkApi } from "./check-api.mjs";
import { allCdnComponents, isOnNpm } from "./components.mjs";

const webRoot = fileURLToPath(new URL("..", import.meta.url));

/** The CDN-only components in components.json, with their package directories. */
export function cdnOnlyComponentRoots(manifest = allCdnComponents()) {
  return manifest
    .filter((component) => !isOnNpm(component))
    .map(({ name }) => ({ name, root: join(webRoot, "components", name) }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packageTests = process.argv.includes("--package-tests");
  for (const { name, root } of cdnOnlyComponentRoots()) {
    const build = spawnSync("pnpm", ["--dir", root, "build"], { stdio: "inherit" });
    if (build.error) throw build.error;
    if (build.status !== 0) {
      process.stderr.write(`${name}: the declaration build failed.\n`);
      process.exit(build.status ?? 1);
    }
    const report = await checkApi(root);
    for (const violation of report.casingViolations) process.stderr.write(`${violation}\n`);
    if (report.casingViolations.length) process.exitCode = 1;
    if (report.changes.length) {
      process.stderr.write(
        `${report.package}: the built API differs from the approved api/ contract.\n`,
      );
      for (const change of report.changes) process.stderr.write(change.diff);
      process.stderr.write(
        `Review the proposed declarations in components/${name}/build/api/. Do not update api/ without explicit approval.\n`,
      );
      process.exitCode = 1;
    } else if (!report.casingViolations.length) {
      process.stdout.write(`${report.package}: public API matches api/.\n`);
    }
    if (packageTests && existsSync(join(root, "vitest.package.config.ts"))) {
      const tests = spawnSync(
        "pnpm",
        ["--dir", root, "exec", "vitest", "run", "--config", "vitest.package.config.ts"],
        { stdio: "inherit" },
      );
      if (tests.error) throw tests.error;
      if (tests.status !== 0) {
        process.stderr.write(`${name}: the package tests failed.\n`);
        process.exitCode = 1;
      }
    }
  }
}
