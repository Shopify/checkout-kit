import type { ElementContract, HostContract, HostPeer, Json } from "@shopify/embedded-protocol";
import type { HostTypes } from "@shopify/embedded-protocol";

// @ts-expect-error Generated files are not a public package entry point.
import type { Contract } from "@shopify/embedded-protocol/src/generated/host";

export type PublicSurface = [
  ElementContract,
  HostContract,
  HostPeer,
  Json,
  HostTypes.ReadyResult,
  Contract,
];
