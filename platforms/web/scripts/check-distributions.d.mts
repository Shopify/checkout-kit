import type { CdnComponent } from "./components.mjs";

export interface Distributions {
  readonly components: readonly CdnComponent[];
  readonly channel: string;
  readonly exports: readonly string[];
  /** Each `dist/` path, mapped to its text. */
  readonly npmFiles: ReadonlyMap<string, string>;
  /** The `dist-cdn/` paths. */
  readonly cdnFiles: readonly string[];
  /** The built CDN loader's `supportedComponents`. */
  readonly loaderComponents: readonly string[];
}

export declare function distributionProblems(distributions: Distributions): string[];
