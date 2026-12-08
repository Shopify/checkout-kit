# Embedded Protocol (EP)

The Embedded Protocol is how a page talks to a page it embeds: both ends exchange JSON-RPC 2.0
messages over `postMessage`, or over a `MessagePort` the host hands the element. The embedding page
is the **host**, and the embedded page is the **element**. Its methods are `ep.*`, for example
`ep.ready_request`, `ep.commit_request` and `ep.update`.

EP is not the [Embedded Checkout Protocol](../embedded-checkout-protocol/README.md) (ECP, `ec.*`).
They are separate protocols with separate transports. Checkout Kit speaks both, and maps what it
receives over EP onto the checkout events it already reports for ECP, so a merchant's integration
doesn't change.

## Contract

The contract is the pair of OpenRPC documents published for version `2026-08-25`:

- [Host](https://shopify.dev/ucp/shop-pay-handler/2026-08-25/shop_pay.host.openrpc.json): the methods
  the host receives.
- [Element](https://shopify.dev/ucp/shop-pay-handler/2026-08-25/shop_pay.element.openrpc.json): the
  methods the element receives.

They refer to the UCP `2026-08-25` schemas for the checkout, errors and messages, which EP carries
as they are. Where a document and any prose disagree, the document wins.

The published specification is not runtime support. A page answers with EP only if it chooses to;
Kit follows whichever protocol the page's handshake opens with.

`source-lock.json` pins the documents by URL and `sha256`, and `services/` vendors them byte for
byte. A change to either one fails the tests; the contract changes only through `update-contract`.

## Layout

```text
embedded-protocol/
  services/                  the two OpenRPC documents, vendored unmodified
  source-lock.json           the version, and each document's source URL and sha256
  scripts/
    contract.mjs             check and update the vendored contract
    openrpc.mjs              reads the documents into a language-neutral model
    generate_typescript.mjs  the TypeScript generator
  languages/typescript/      @shopify/embedded-protocol
    src/generated/           generated from the contract: the version and the typed methods
    src/peer.ts              the JSON-RPC peer: typed dispatch and request/response correlation
    src/envelope.ts          the answers a method returns, and the JSON helpers they use
    src/launch.ts            the launch URL helper and message detection
    src/ucp.ts               the UCP wire types the contract refers to
    test/
```

## Commands

From this package directory, after `pnpm install --frozen-lockfile`:

```sh
pnpm codegen:typescript   # regenerate TypeScript from the vendored contract
pnpm test                # package tests, including generated-code freshness
pnpm lint                # type-check and lint
node scripts/contract.mjs check          # verify the pin; --remote compares published documents
node scripts/contract.mjs update --version <YYYY-MM-DD>
```

These commands target Embedded Protocol, not Embedded Checkout Protocol (ECP).

To move to a new version of the contract, run `node scripts/contract.mjs update --version <YYYY-MM-DD>`, then
`pnpm codegen:typescript`, review the diff of `services/` and `src/generated/`, and fix what the type-checker and the
tests report. The tests list every method each side receives, so a method added, removed or renamed
in the contract is a decision, not a surprise.

## TypeScript

`@shopify/embedded-protocol` is a private workspace package that the Web SDK bundles. It isn't a
standalone npm package, and Kotlin and Swift bindings aren't generated yet. The OpenRPC documents
are the single source those generators would read.

| Export | What it is |
| --- | --- |
| `SPEC_VERSION` | The pinned contract version, generated. |
| `HostContract`, `ElementContract`, `HostTypes`, `ElementTypes` | Types generated from the documents: each side's requests, with their params and results, its notifications, and the component schemas. |
| `Peer`, `HostPeer`, `ElementPeer` | One end of the channel. It dispatches the requests and notifications it receives to handlers, answers an array of requests with an array, correlates the requests it sends with their answers, and moves the ports in an answer with it. |
| `ok`, `refuse`, `isRefusal` | The answers a method returns: a success carrying the contract version, a refusal with one error message, and a check for a peer's refusal. |
| `url`, `isEmbeddedProtocolFrame` | Declare support on a launch URL, and tell an EP message from any other. |

Import a build's runtime from `@shopify/embedded-protocol/envelope`, `/launch` or `/peer`, and types from the
package root, so the build bundles only the parts it uses. The root also exports all of the runtime.

The generated types are exact for what the contract describes in TypeScript. The UCP schemas it refers
to are mapped, in `UCP_TYPES` in the generator, to the hand-written wire types in `src/ucp.ts`; a
checkout is carried as a JSON object and decoded by whoever needs its fields. The generator refuses a
schema reference it has no mapping for, or a keyword it can't convert, instead of emitting `unknown`.
It converts `not` only in the form the contract uses, `not: {required: [names]}`, as a union whose
members each forbid one of the names.

A `Peer` types what it sends and what its handlers return, and takes params without an argument only
for a method whose params are all optional. It hands a handler its params as `unknown`.
What arrives on the channel is the sender's to get right, so a handler checks it, and throws
`InvalidParams` when it isn't what the method takes. The peer answers `-32601` for a method it has no
handler for, `-32602` for `InvalidParams`, and `-32603` for any other failure, always on the id of the
request, which may be null. It answers `-32600` for a request it can't read, for each member of an
array that isn't JSON-RPC, and for an empty array; a lone message that isn't JSON-RPC is another
sender's, and is left alone. A response settles its request only with a result or a well-formed error,
not both. The requests it sends are numbered `kit-ep-<n>`.

## Checkout Kit on the Web

The Web SDK hosts a page that speaks EP through
[`@shopify/checkout-kit-embedded-host`](../../../platforms/web/internal/embedded-host/README.md), whose
README describes how Kit negotiates the protocol, answers the page and reports its checkouts.
