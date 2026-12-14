import { installTestTelemetryFactory } from "../test/telemetry.test-helpers";
import { installTestWalletAdapterFactory } from "../src/wallets-adapter.test-helpers";

// Default every test to a telemetry client with a stubbed transport so no
// test can post metrics to the production OTLP endpoint.
installTestTelemetryFactory();
// Default every wallet element to a deterministic adapter rather than the production default.
installTestWalletAdapterFactory();
