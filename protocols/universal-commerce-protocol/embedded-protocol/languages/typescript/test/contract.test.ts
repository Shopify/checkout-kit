import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { verifyContract } from "../../../scripts/contract.mjs";
import { GENERATED_DIR, generateTypescript } from "../../../scripts/generate_typescript.mjs";
import { loadContract } from "../../../scripts/openrpc.mjs";
import { SPEC_VERSION, type ElementTypes, type HostTypes } from "../src";

const lock = JSON.parse(
  readFileSync(new URL("../../../source-lock.json", import.meta.url), "utf8"),
);

describe("the pinned contract", () => {
  test("exposes the pinned spec version", () => {
    expect(SPEC_VERSION).toBe(lock.protocolVersion);
  });

  test("matches the documents it pins", async () => {
    expect(await verifyContract()).toEqual([]);
  });

  test("keeps the generated TypeScript in step with the contract", async () => {
    const generated = generateTypescript(await loadContract());

    expect(Object.keys(generated).sort()).toEqual([
      `${GENERATED_DIR}/element.ts`,
      `${GENERATED_DIR}/host.ts`,
      `${GENERATED_DIR}/version.ts`,
    ]);
    for (const [file, content] of Object.entries(generated)) {
      expect(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"), file).toBe(
        content,
      );
    }
  });

  // The type-check fails if a type allows what its @ts-expect-error line does.
  test("types what the launch parameters, the handshake and a checkout to create require and forbid", () => {
    const ucp = { version: SPEC_VERSION, status: "success" } as const;
    const finalizer: ElementTypes.ParamsFinalizer = {
      ep_version: SPEC_VERSION,
      ep_finalizer: true,
      ep_auth: "token",
    };
    const hostCompletes: ElementTypes.ParamsNonFinalizer = {
      ep_version: SPEC_VERSION,
      ep_finalizer: false,
      ep_auth: "token",
      ep_capabilities: ["payment_instrument"],
    };
    // @ts-expect-error Shop Pay completing needs the host's token.
    const finalizerWithoutAuth: ElementTypes.ParamsFinalizer = {
      ep_version: SPEC_VERSION,
      ep_finalizer: true,
    };
    // @ts-expect-error The host completing needs it too.
    const hostCompletesWithoutAuth: ElementTypes.ParamsNonFinalizer = {
      ep_version: SPEC_VERSION,
      ep_finalizer: false,
      ep_capabilities: ["payment_instrument"],
    };
    const upgrade: HostTypes.ReadySuccess = { ucp, upgrade: { port: {} } };
    const credential: HostTypes.ReadySuccess = { ucp, credential: "token" };
    // @ts-expect-error A handshake upgrades the channel or hands over a credential, not both.
    const both: HostTypes.ReadySuccess = { ucp, upgrade: { port: {} }, credential: "token" };
    const create: ElementTypes.CheckoutCreate = { cart_id: "gid://shopify/Cart/1" };
    const created = { cart_id: "gid://shopify/Cart/1", id: "gid://shopify/Checkout/1" };
    // @ts-expect-error A checkout for Shop Pay to create has no id yet.
    const createWithId: ElementTypes.CheckoutCreate = created;

    expect([
      finalizer,
      hostCompletes,
      finalizerWithoutAuth,
      hostCompletesWithoutAuth,
      upgrade,
      credential,
      both,
      create,
      createWithId,
    ]).toHaveLength(9);
  });

  // A contract update changes this list; review each addition, removal and rename.
  test("lists the methods each side receives", async () => {
    const { host, element } = await loadContract();
    const names = (side: { methods: { name: string; kind: string }[] }, kind: string) =>
      side.methods.filter((method) => method.kind === kind).map((method) => method.name);

    expect(names(host, "request")).toEqual([
      "ep.ready_request",
      "ep.auth_request",
      "ep.get_request",
      "ep.update_request",
      "ep.window.open_request",
      "ep.window.resize_request",
      "ep.commit_request",
    ]);
    expect(names(host, "notification")).toEqual([
      "ep.error",
      "ep.complete",
      "ep.update",
      "ep.window.start",
      "ep.window.dismiss",
    ]);
    expect(names(element, "request")).toEqual(["ep.start_request", "ep.update_request"]);
    expect(names(element, "notification")).toEqual(["ep.update", "ep.window.dismiss"]);
  });
});
