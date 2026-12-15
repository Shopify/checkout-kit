import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const checker = join(root, "scripts/check-experiments.mjs");
const fixtures: string[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("excludes experiments from every public npm and CDN artifact", () => {
  expect(() =>
    execFileSync(process.execPath, [checker, join(root, "dist"), join(root, "dist-cdn")], {
      stdio: "pipe",
    }),
  ).not.toThrow();
});

it("excludes experiments and preview output from the actual npm tarball", async () => {
  const dir = await mkdtemp(join(tmpdir(), "checkout-pack-experiments-"));
  fixtures.push(dir);
  const tarball = join(dir, "package.tgz");
  // pnpm verify runs after the build; do not rebuild shared dist/ while other tests read it.
  execFileSync("pnpm", ["pack", "--config.ignore-scripts=true", "--out", tarball], {
    cwd: root,
    stdio: "pipe",
  });
  execFileSync("tar", ["-xzf", tarball, "-C", dir]);
  execFileSync(process.execPath, [checker, join(dir, "package")], { stdio: "pipe" });
  const files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" });
  expect(files).not.toMatch(/sample\/|dist-experimental\/|\/experiments\//);
});

it("builds an optimized experimental preview with the enabled experiments", async () => {
  const dir = await mkdtemp(join(tmpdir(), "checkout-preview-experiments-"));
  fixtures.push(dir);
  execFileSync(
    "pnpm",
    ["exec", "vite", "build", "--config", "sample/vite.experiments.config.ts", "--outDir", dir],
    { cwd: root, stdio: "pipe" },
  );
  const assets = join(dir, "assets");
  const javascript = (
    await Promise.all(
      (
        await readdir(assets)
      )
        .filter((name) => name.endsWith(".js"))
        .map((name) => readFile(join(assets, name), "utf8")),
    )
  ).join("\n");
  expect(javascript).toContain("data-experimental-inline");
  expect(javascript).toContain("inline (experimental)");
  expect(javascript).not.toContain("__CHECKOUT_EXPERIMENT_");
});
