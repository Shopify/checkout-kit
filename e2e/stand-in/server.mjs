// Serves the stand-in checkout over HTTPS on the loopback interface. Both SDKs load only
// HTTPS checkout URLs, so e2e/scripts/stand_in_checkout makes a certificate that the
// simulator or emulator trusts and passes it in here.
//
// Usage: node server.mjs <port> <certificate.pem> <key.pem>
import { createServer } from "node:https";
import { readFileSync } from "node:fs";

const [port, certificate, key] = process.argv.slice(2);
if (!port || !certificate || !key) {
  console.error("Usage: node server.mjs <port> <certificate.pem> <key.pem>");
  process.exit(2);
}

const page = readFileSync(new URL("./checkout.html", import.meta.url));

function handle(request, response) {
  const path = new URL(request.url ?? "/", "https://localhost").pathname;
  if (path === "/health") {
    response.writeHead(200, { "content-type": "text/plain" }).end("ok");
  } else if (path === "/checkout" || path.startsWith("/checkout/")) {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(page);
  } else {
    response.writeHead(404).end("Not found");
  }
}

const options = { cert: readFileSync(certificate), key: readFileSync(key) };
// WebKit and adb can resolve localhost to either address, so listen on both.
for (const host of ["127.0.0.1", "::1"]) {
  createServer(options, handle)
    .on("error", (error) => {
      // A host without IPv6 loopback still serves the IPv4 address.
      if (host === "::1" && error.code === "EADDRNOTAVAIL") return;
      console.error(`Stand-in checkout could not listen on ${host}:${port}: ${error.message}`);
      process.exit(1);
    })
    .listen(Number(port), host, () => console.log(`Stand-in checkout on https://${host}:${port}`));
}
