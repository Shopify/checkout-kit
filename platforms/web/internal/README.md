# Internal packages

Internal packages are private workspace packages assembled into the Web umbrella.
Their package names describe their role; privacy is declared by `private: true`
in each manifest and does not appear in import paths.

| Location        | Package                               | Responsibility                                                                                       |
| --------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `core`          | `@shopify/checkout-kit-core`          | Foundational modules exposed through explicit, module-scoped subpaths.                               |
| `embedded-host` | `@shopify/checkout-kit-embedded-host` | Hosts a page that speaks the Embedded Protocol, for `<shopify-universal-checkout>` and `<shop-pay>`. |
| `telemetry`     | `@shopify/checkout-kit-telemetry`     | Telemetry client and transport, with its own test project.                                           |

`embedded-host` is the Web adapter for the Embedded Protocol: it answers the page's handshake,
starts it, and reports its checkouts as the notifications each component's reducer reads. Its
wire contract and typed JSON-RPC peer are the
[Embedded Protocol bindings](../../../protocols/universal-commerce-protocol/embedded-protocol/README.md),
not part of core, so a component that doesn't speak the protocol, such as `<shopify-checkout>`,
doesn't carry them. [Its README](embedded-host/README.md) describes how Kit speaks EP.

[Core](core/README.md) owns one manifest. Its checkout module lives in
`core/checkout` and exposes `@shopify/checkout-kit-core/checkout` subpaths.
Components and internal packages import one another through declared package
exports. Dependency-cruiser rejects relative imports across packages or core
modules, runtime cycles, and dependencies from internals into components or the
public umbrella.

Workspace discovery supports `internal/*`. Platform source checks discover
`internal/**/src`; telemetry retains its existing formatting and test ownership.
Use workspace links and package exports instead of TypeScript path aliases.

When adding a package, update this inventory and declare its dependencies in its
manifest. Keep lifecycle and protocol state belonging to a component there.
