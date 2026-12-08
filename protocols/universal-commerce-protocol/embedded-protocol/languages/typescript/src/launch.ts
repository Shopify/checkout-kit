import { SPEC_VERSION } from "./generated/version";

const LAUNCH_PARAMETER_PREFIX = "ep_";
const METHOD_PREFIX = "ep.";

/**
 * Declares support for the Embedded Protocol on an https launch URL: `ep_version`, and
 * no other `ep_` parameter, which the page decides or the contract reserves. Every other
 * parameter is kept as it is written.
 */
export function url(input: string | URL): string {
  const href = String(input);
  if (new URL(href).protocol !== "https:") throw new TypeError("a launch URL must use https");
  const hashIndex = href.indexOf("#");
  const fragment = hashIndex === -1 ? "" : href.slice(hashIndex);
  const withoutFragment = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const queryIndex = withoutFragment.indexOf("?");
  const base = queryIndex === -1 ? withoutFragment : withoutFragment.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : withoutFragment.slice(queryIndex + 1);
  const params = query
    .split("&")
    .filter((part) => part !== "" && !parameterName(part).startsWith(LAUNCH_PARAMETER_PREFIX));
  params.push(`ep_version=${SPEC_VERSION}`);
  return `${base}?${params.join("&")}${fragment}`;
}

/** Whether a posted message, or an array of them, carries an Embedded Protocol method. */
export function isEmbeddedProtocolFrame(data: unknown): boolean {
  return (Array.isArray(data) ? data : [data]).some(
    (member) =>
      typeof member === "object" &&
      member !== null &&
      typeof (member as { method?: unknown }).method === "string" &&
      (member as { method: string }).method.startsWith(METHOD_PREFIX),
  );
}

function parameterName(part: string): string {
  const name = part.split("=")[0] ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
