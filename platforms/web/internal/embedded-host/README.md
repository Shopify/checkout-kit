# Embedded Protocol host

`@shopify/checkout-kit-embedded-host` is how the Web SDK hosts a page that speaks the
[Embedded Protocol](../../../../protocols/universal-commerce-protocol/embedded-protocol/README.md) (EP).
`<shopify-universal-checkout>` and `<shop-pay>` speak EP when the page they present does, and ECP as
before when it doesn't. The protocol stays behind the components: the events and types they report
don't change.

**Negotiation.** The launch URL carries `ep_version` beside the `ec_*` parameters. Kit sets no other
`ep_` parameter and removes any the URL already had. The page's first handshake picks the protocol for
the session: `ep.ready_request` for EP, `ec.ready` for ECP. After that the session drops the other
family's messages.

**Host methods.** For the page, Kit answers `ep.ready_request` and `ep.commit_request`, and takes
`ep.update`, `ep.complete` and `ep.error`. After the handshake it sends the page `ep.start_request`
bare, but only once it has answered that handshake successfully: one it answers with an error starts
nothing, not even for an earlier handshake still waiting. A method it has no handler for is answered with `-32601`.

**Lifecycle.** A checkout becomes a `start` event the first time Kit sees it, from `ep.commit_request`
or `ep.update`. Later `ep.update` snapshots are `update` events. `ep.complete` is a `complete` event, and
doesn't close the window, as with ECP. Completions don't end the session either: the page announces no
count of checkouts, so another can still arrive after the others complete. A snapshot the component drops
as invalid doesn't count: the checkout's next valid snapshot is still its `start`, and a dropped
`ep.complete` doesn't complete it. The element completes the checkout, so Kit answers
`ep.commit_request` as the contract says for that case, by echoing the checkout. It refuses an
`ep.commit_request` with `-32602` for a checkout it saw complete. One id can name several shops'
checkouts, so the refusal holds for each shop that a completed copy names, and for every shop when
either copy names none. A copy names the shop of the first Shop Pay handler with a `config.shop_id`,
which `shopOf()` in `src/shop.ts` reads: Kit reads `"02002"`, `"2002"` and `2002` as one shop. Shopify
takes only a string of digits there, and refuses a number as `invalid_input`.
An `ep.error` ends the session and closes the window, as UCP requires of a host, unless every one of
its messages is recoverable; then it is logged and ignored. A start the page refuses ends the session
the same way. `context.shopId` reads `config.shop_id` in another way: it is the Shop GID of the first
Shop Pay handler whose `config.shop_id` is a string of digits with no leading zero, else the
checkout's id. `sessionId` is the last segment of the page's URL, and `revision` counts the messages
Kit has received.

A page answers its `ep.start_request` once it is ready to be seen, after the `ep.update` for every checkout
that is ready, so the first `start` event usually comes before the answer. With a login to finish first the
answer comes first and the checkouts follow once the buyer has signed in. Kit times the navigation from the
first `start` event, never from the answer.

**Transport.** A component hands the peer a message only after checking its source window, its origin and
that the presentation is active. Answers go back to the window and origin that sent the request. Kit
doesn't answer after the session closes, and closing the session closes its peer, which stops waiting
for any answer the page still owes.

**Distribution.** The host code is a separate chunk that loads when a session opens, so the page's first
handshake finds it ready. `<shopify-checkout>`, which speaks only ECP, doesn't carry it.
