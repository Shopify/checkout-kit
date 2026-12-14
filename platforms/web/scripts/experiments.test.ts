// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

import { experimentDefines } from "./experiments";

const checker = fileURLToPath(new URL("./check-experiments.mjs", import.meta.url));
const fixtures: string[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it("only enables explicitly selected experiments", () => {
  expect(experimentDefines()).toEqual({
    __CHECKOUT_EXPERIMENT_INLINE__: "false",
  });
  expect(experimentDefines(["INLINE"])).toEqual({
    __CHECKOUT_EXPERIMENT_INLINE__: "true",
  });
});

it.each([
  ["sample.js", 'option.textContent = "inline (experimental)"'],
  ["chunk.js", 'iframe.setAttribute("data-experimental-inline", "")'],
  [
    "chunk.js.map",
    JSON.stringify({ sourcesContent: ["Inline checkout requires a connected element"] }),
  ],
  ["inline.d.ts", "declare const __CHECKOUT_EXPERIMENT_INLINE__: boolean"],
  ["sample.js", 'element.setAttribute("data-experimental-feature", "")'],
  ["index.d.ts", "declare const __CHECKOUT_EXPERIMENT_FEATURE__: boolean"],
  [
    "custom-elements.json",
    JSON.stringify({ modules: [{ path: "components/example/src/experiments/feature.ts" }] }),
  ],
])("rejects experimental content in %s", async (name, source) => {
  const dir = await mkdtemp(join(tmpdir(), "checkout-experiments-"));
  fixtures.push(dir);
  await mkdir(join(dir, "nested"));
  await writeFile(join(dir, "nested", name), source);
  expect(() => execFileSync(process.execPath, [checker, dir], { stdio: "pipe" })).toThrow(
    /Experimental code or metadata/,
  );
});

it("checks paths within the artifact even when its checkout is under experiments/", async () => {
  const dir = await mkdtemp(join(tmpdir(), "checkout-experiments-"));
  fixtures.push(dir);
  const dist = join(dir, "experiments", "worktree", "dist");
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, "chunk.js"), 'export const parts = "a,b".split(",")');
  expect(() => execFileSync(process.execPath, [checker, dist], { stdio: "pipe" })).not.toThrow();

  await mkdir(join(dist, "experiments"));
  await writeFile(join(dist, "experiments", "feature.js"), "export {}");
  expect(() => execFileSync(process.execPath, [checker, dist], { stdio: "pipe" })).toThrow(
    /Experimental code or metadata/,
  );
});
