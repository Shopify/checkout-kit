/** An entry in components.json. */
export interface CdnComponent {
  readonly name: string;
  readonly module?: string;
  readonly channels: readonly string[];
  /** `false` for a CDN-only component, with no npm subpath. */
  readonly npm?: boolean;
}

export declare const CDN_CHANNELS: readonly string[];
export declare function resolveCdnChannel(value?: string): string;
export declare function allCdnComponents(
  manifest?: readonly CdnComponent[],
): readonly CdnComponent[];
export declare function isOnNpm(component: CdnComponent): boolean;
export declare function npmComponents(manifest?: readonly CdnComponent[]): readonly CdnComponent[];
export declare function cdnOnlySourceGlobs(manifest?: readonly CdnComponent[]): string[];
export declare function cdnComponentsFor(channel: string): readonly CdnComponent[];
