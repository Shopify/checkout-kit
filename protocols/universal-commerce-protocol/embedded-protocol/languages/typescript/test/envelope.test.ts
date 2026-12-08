import { describe, expect, test } from "vitest";

import { SPEC_VERSION, isRefusal, ok, refuse } from "../src";

describe("envelopes", () => {
  test("a success carries the pinned version and whatever fields a method adds", () => {
    expect(ok()).toEqual({ ucp: { version: SPEC_VERSION, status: "success" } });
    expect(ok({ checkout: { id: "a" }, messages: [] })).toEqual({
      ucp: { version: SPEC_VERSION, status: "success" },
      checkout: { id: "a" },
      messages: [],
    });
  });

  test("a refusal carries one error message, recoverable unless it says otherwise", () => {
    expect(refuse("not_found_error", "No such checkout.")).toEqual({
      ucp: { version: SPEC_VERSION, status: "error" },
      messages: [
        {
          type: "error",
          code: "not_found_error",
          content: "No such checkout.",
          severity: "recoverable",
        },
      ],
    });
    expect(refuse("broken", "Broken.", "unrecoverable").messages).toEqual([
      expect.objectContaining({ severity: "unrecoverable" }),
    ]);
  });

  test("tells a refusal from every other answer by its status", () => {
    expect(isRefusal(refuse("broken", "Broken."))).toBe(true);
    expect(isRefusal({ ucp: { status: "error" } })).toBe(true);
    expect(isRefusal(ok())).toBe(false);
    expect(isRefusal({ ucp: { status: "success" } })).toBe(false);
    for (const answer of [undefined, null, "error", 1, [], {}, { ucp: "error" }]) {
      expect(isRefusal(answer)).toBe(false);
    }
  });
});
