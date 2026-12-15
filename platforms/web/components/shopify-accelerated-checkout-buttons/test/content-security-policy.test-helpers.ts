import page from "../documentation/content-security-policy.md?raw";

/** The merchant page that lists the hosts a store's Content Security Policy must allow. */
export const contentSecurityPolicyPage: string = page;

/** The host of each row of the page's `connect-src` table, sorted. */
export function documentedConnectSrcHosts(markdown: string = page): string[] {
  const origins = [...markdown.matchAll(/^\| `(https:\/\/[^`]+)` \|/gm)].map(
    (match) => match[1] ?? "",
  );
  return sortedUnique(origins.map((origin) => new URL(origin).host));
}

/**
 * The `shopifysvc.com` hosts a script names, sorted. Shopify's telemetry and error reporting
 * receive on that domain, so these are the hosts the script can report to.
 */
export function shopifysvcHosts(script: string): string[] {
  const hosts = script.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.shopifysvc\.com\b/gi) ?? [];
  return sortedUnique(hosts.map((host) => host.toLowerCase()));
}

function sortedUnique(values: readonly string[]): string[] {
  const unique = [...new Set(values)];
  unique.sort();
  return unique;
}
