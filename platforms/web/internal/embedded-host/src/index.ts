import type { createHost } from "./host";

export function sessionIdFromUrl(url: URL): string {
  return url.pathname.split("/").filter(Boolean).at(-1) ?? "session";
}

export interface EmbeddedProtocolModule {
  readonly createHost: typeof createHost;
}

export class EmbeddedProtocolLoader {
  #module?: EmbeddedProtocolModule;
  #loading?: Promise<EmbeddedProtocolModule>;

  get loaded(): EmbeddedProtocolModule | undefined {
    return this.#module;
  }

  load(): Promise<EmbeddedProtocolModule> {
    this.#loading ??= import("./host").then(
      (module) => (this.#module = module),
      (error: unknown) => {
        this.#loading = undefined;
        throw error;
      },
    );
    return this.#loading;
  }
}

export const embeddedProtocol: EmbeddedProtocolLoader = new EmbeddedProtocolLoader();
