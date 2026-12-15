import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

// Keep experiment-specific signatures here when adding a new experiment. Scan
// declarations, manifests and maps as well as JS: dead-code removal only covers JS.
// Match actual module paths, allowing the manifest script's exclusion glob.
const forbidden =
  /__CHECKOUT_EXPERIMENT_|data-experimental-|inline \(experimental\)|Inline checkout requires|Inline checkout could not|(?:^|[/\\])experiments[/\\][\w.-]+/;

export async function assertNoExperiments(directory, root = directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await assertNoExperiments(path, root);
    } else if (
      forbidden.test(relative(root, path)) ||
      forbidden.test(await readFile(path, "utf8"))
    ) {
      throw new Error(`Experimental code or metadata in public artifact: ${path}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) throw new Error("Pass at least one public artifact directory.");
  for (const directory of directories) await assertNoExperiments(directory);
}
