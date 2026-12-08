import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, test } from "vitest";

import * as protocol from "@shopify/embedded-protocol";

import * as envelope from "@shopify/embedded-protocol/envelope";
import * as launch from "@shopify/embedded-protocol/launch";
import * as peer from "@shopify/embedded-protocol/peer";

import { isEmbeddedProtocolFrame, url } from "../src/launch";
import { isRecord, isRefusal, ok, refuse } from "../src/envelope";
import { Peer, InvalidParams, PeerError } from "../src/peer";
import { SPEC_VERSION } from "../src/generated/version";

describe("package exports", () => {
  test("accepts public type imports and rejects generated source imports", () => {
    const fixture = fileURLToPath(new URL("./fixtures/package-exports.ts", import.meta.url));
    const program = ts.createProgram([fixture], {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      types: [],
    });
    const diagnostics = ts.getPreEmitDiagnostics(program);

    expect(
      diagnostics.map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      ),
    ).toEqual([]);
  });

  test("exports each part of the runtime on its own, for builds that need only that part", () => {
    expect({ ...envelope }).toEqual({ isRecord, isRefusal, ok, refuse });
    expect({ ...launch }).toEqual({ isEmbeddedProtocolFrame, url });
    expect({ ...peer }).toEqual({ InvalidParams, Peer, PeerError });
  });

  test("exports the runtime the components use, and nothing else", () => {
    expect({ ...protocol }).toEqual({
      SPEC_VERSION,
      InvalidParams,
      Peer,
      PeerError,
      isEmbeddedProtocolFrame,
      isRecord,
      isRefusal,
      ok,
      refuse,
      url,
    });
  });
});
