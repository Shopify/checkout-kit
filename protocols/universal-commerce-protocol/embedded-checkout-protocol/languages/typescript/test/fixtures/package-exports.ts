import type {EmbeddedCheckoutProtocol} from '@shopify/embedded-checkout-protocol';
import type {Delegation as PublicDelegation} from '@shopify/embedded-checkout-protocol/notifications';
import type {embeddedCheckoutMethods as PublicMethods} from '@shopify/embedded-checkout-protocol/methods';
import type {url} from '@shopify/embedded-checkout-protocol/url';

// @ts-expect-error Generated files are not a public package entry point.
import type {Delegation} from '@shopify/embedded-checkout-protocol/src/generated/ProtocolNotifications';
