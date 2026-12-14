// Serves the stand-in checkout over HTTPS on the loopback interface. Both SDKs load only
// HTTPS checkout URLs, so e2e/scripts/stand_in_checkout makes a certificate that the
// simulator or emulator trusts and passes it in here. The platform and device let the page
// end its own web content process.
//
// Usage: node server.mjs <port> <certificate.pem> <key.pem> [<ios|android> <device id>]
import { execFile } from "node:child_process";
import { createServer } from "node:https";
import { readFileSync } from "node:fs";

const [port, certificate, key, platform, device] = process.argv.slice(2);
if (!port || !certificate || !key) {
  console.error("Usage: node server.mjs <port> <certificate.pem> <key.pem> [<ios|android> <device id>]");
  process.exit(2);
}

// Both SDKs send this header on a preload request, and only there.
function isPreload(request) {
  return request.headers["shopify-purpose"] === "prefetch";
}

// The page shows which request loaded it, so a test can tell a page that the kit kept from its
// preload apart from a page that the kit loaded again when checkout opened.
const loadedByPlaceholder = "stand-in-loaded-by-unknown";
const template = readFileSync(new URL("./checkout.html", import.meta.url), "utf8");
if (!template.includes(loadedByPlaceholder)) {
  console.error(`checkout.html has no ${loadedByPlaceholder} marker`);
  process.exit(2);
}
const pages = {
  preload: template.replace(loadedByPlaceholder, "stand-in-loaded-by-preload"),
  present: template.replace(loadedByPlaceholder, "stand-in-loaded-by-present"),
};

// After POST /offline the server refuses connections for this long: long enough for the
// page's reload to fail, and short enough for a test to open checkout again soon after.
const offlineMilliseconds = 2000;

function log(error) {
  if (error) console.error(error.message);
}

// Ends the processes that render web content for this device, as the system does when it
// runs short of memory.
function endWebContent() {
  if (platform === "ios") {
    // Every process of a simulator is a child of its launchd_sim, whose arguments name the device.
    execFile("pgrep", ["-f", `launchd_sim .*${device}`], (error, stdout) => {
      const launchd = stdout.trim().split("\n")[0];
      if (!launchd) return log(error ?? new Error(`No launchd_sim for ${device}`));
      execFile("pkill", ["-9", "-P", launchd, "-f", "com.apple.WebKit.WebContent"], log);
    });
  } else {
    // The run made adbd root to trust its certificate, so the shell can end the WebView's
    // isolated renderer process.
    execFile("adb", ["-s", device, "shell", "pkill -9 -f :sandboxed_process"], log);
  }
}

function handle(request, response) {
  const url = new URL(request.url ?? "/", "https://localhost");
  const path = url.pathname;
  const preloadStatus = Number(url.searchParams.get("preloadStatus"));
  const status = Number(url.searchParams.get("status"));
  if (path === "/health") {
    response.writeHead(200, { "content-type": "text/plain" }).end("ok");
  } else if (preloadStatus >= 400 && preloadStatus <= 599 && isPreload(request)) {
    // Fails the preload of a checkout that loads normally when it is presented.
    response.writeHead(preloadStatus, { "cache-control": "no-store" }).end("Preload refused");
  } else if (request.method === "POST" && path === "/offline") {
    response.on("finish", goOffline);
    response.writeHead(204).end();
  } else if (request.method === "POST" && path === "/end-web-content") {
    if (!["ios", "android"].includes(platform) || !device) {
      response.writeHead(501).end();
      return;
    }
    response.on("finish", endWebContent);
    response.writeHead(202).end();
  } else if ((path === "/checkout" || path.startsWith("/checkout/")) && status >= 400 && status <= 599) {
    // Fails the checkout page load on purpose.
    response.writeHead(status, { "content-type": "text/plain", "cache-control": "no-store" });
    response.end("Stand-in checkout failed on purpose");
  } else if (path === "/checkout" || path.startsWith("/checkout/")) {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(pages[isPreload(request) ? "preload" : "present"]);
  } else {
    response.writeHead(404).end("Not found");
  }
}

const options = { cert: readFileSync(certificate), key: readFileSync(key) };
const servers = [];
let offline = false;

// Refuses every connection for a moment, as a host the device cannot reach would.
function goOffline() {
  if (offline) return;
  offline = true;
  const listening = servers.filter(({ server }) => server.listening);
  for (const { server } of listening) {
    server.close();
    server.closeAllConnections();
  }
  setTimeout(() => {
    offline = false;
    for (const { server, host } of listening) server.listen(Number(port), host);
  }, offlineMilliseconds);
}

// WebKit and adb can resolve localhost to either address, so listen on both.
for (const host of ["127.0.0.1", "::1"]) {
  const server = createServer(options, handle)
    .on("error", (error) => {
      // A host without IPv6 loopback still serves the IPv4 address.
      if (host === "::1" && error.code === "EADDRNOTAVAIL") return;
      console.error(`Stand-in checkout could not listen on ${host}:${port}: ${error.message}`);
      process.exit(1);
    })
    .on("listening", () => console.log(`Stand-in checkout on https://${host}:${port}`));
  servers.push({ server, host });
  server.listen(Number(port), host);
}
