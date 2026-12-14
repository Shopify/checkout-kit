package com.shopify.checkoutkit.internal.telemetry

import android.content.Context
import android.content.pm.ApplicationInfo
import com.shopify.ucp.embedded.checkout.EmbeddedCheckoutProtocol

internal enum class TelemetryErrorCategory(internal val wireValue: String) {
    Http("http"),
    Navigation("navigation"),
    Protocol("protocol"),
    RenderProcess("render_process"),
    Unknown("unknown"),
}

internal enum class TelemetryErrorStage(internal val wireValue: String) {
    Initialization("initialization"),
    Load("load"),
    Message("message"),
    Presentation("presentation"),
}

internal enum class TelemetryErrorCode(internal val wireValue: String) {
    Client("4xx"),
    Server("5xx"),
    Cancelled("cancelled"),
    ConnectionLost("connection_lost"),
    CannotConnect("cannot_connect"),
    Dns("dns"),
    TerminalError("terminal_error"),
    Timeout("timeout"),
    Unknown("unknown"),
}

internal enum class TelemetryErrorReason(internal val wireValue: String) {
    StorefrontPasswordRequired("storefront_password_required"),
    CustomerAccountRequired("customer_account_required"),
    CartExpired("cart_expired"),
    CartCompleted("cart_completed"),
    InvalidCart("invalid_cart"),
    UnrecoverableFailure("unrecoverable_failure"),
    Unknown("unknown"),
}

internal class TelemetryProtocolMethod private constructor(internal val wireValue: String) {
    companion object {
        fun fromMethod(method: String): TelemetryProtocolMethod =
            TelemetryProtocolMethod(
                if (method in EmbeddedCheckoutProtocol.Event.all) method else "unknown",
            )
    }
}

internal enum class TelemetryDecodeFailureType(internal val wireValue: String) {
    Envelope("envelope"),
    Params("params"),
    Serialization("serialization"),
    Unknown("unknown"),
}

internal enum class TelemetryNavigationRetryReason(internal val wireValue: String) {
    Timeout("timeout"),
    ConnectionLost("connection_lost"),
    CannotConnect("cannot_connect"),
    Dns("dns"),
    Unknown("unknown"),
}

internal enum class TelemetryNavigationRetryResult(internal val wireValue: String) {
    Started("started"),
    Failed("failed"),
    NotAttempted("not_attempted"),
}

internal enum class TelemetryNavigationDurationResult(internal val wireValue: String) {
    Success("success"),
    Failure("failure"),
}

internal enum class TelemetryReadyDurationResult(internal val wireValue: String) {
    Ready("ready"),
    NotReady("not_ready"),
}

internal enum class TelemetryProduct(internal val wireValue: String) {
    CheckoutKit("checkout_kit"),
    AcceleratedCheckouts("accelerated_checkouts"),
    CustomerAuth("customer_auth"),
}

internal enum class TelemetryBuildType(internal val wireValue: String) {
    Development("development"),
    Production("production"),
    Unknown("unknown");

    companion object {
        fun fromContext(context: Context): TelemetryBuildType {
            val flags = runCatching { context.applicationInfo.flags }.getOrElse { return Unknown }
            return if (flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) Development else Production
        }
    }
}

internal enum class TelemetryPlatform(internal val wireValue: String) {
    Android("android"),
    ReactNativeAndroid("react-native-android"),
}

internal data class TelemetryErrorMetric(
    val category: TelemetryErrorCategory,
    val stage: TelemetryErrorStage,
    val code: TelemetryErrorCode,
    val retryable: Boolean,
    val isRetry: Boolean = false,
    val reason: TelemetryErrorReason? = null,
)

internal data class TelemetryProtocolDecodeErrorMetric(
    val method: TelemetryProtocolMethod,
    val failureType: TelemetryDecodeFailureType,
)

internal data class TelemetryConfirmationReachedMetric(
    val completionReceived: Boolean,
)

internal data class TelemetryNavigationRetryMetric(
    val reason: TelemetryNavigationRetryReason,
    val result: TelemetryNavigationRetryResult,
)

internal data class TelemetryNavigationDurationMetric(
    val milliseconds: Double,
    val result: TelemetryNavigationDurationResult,
    val preloaded: Boolean,
)

internal data class TelemetryReadyDurationMetric(
    val milliseconds: Double,
    val result: TelemetryReadyDurationResult,
    val preloaded: Boolean,
)

internal data class CheckoutKitTelemetryConfiguration(
    val sdkVersion: String,
    val product: TelemetryProduct = TelemetryProduct.CheckoutKit,
    val platform: TelemetryPlatform = TelemetryPlatform.Android,
    val buildType: TelemetryBuildType = TelemetryBuildType.Unknown,
    val endpoint: String = CheckoutKitTelemetry.PRODUCTION_ENDPOINT,
    val exportIntervalMillis: Long = DEFAULT_EXPORT_INTERVAL_MILLIS,
    val maxPendingMeasurements: Int = DEFAULT_MAX_PENDING_MEASUREMENTS,
)

/** Creates the exporter for a configuration. Tests use it to control the clock and the transport. */
internal typealias OtlpExporterFactory = (CheckoutKitTelemetryConfiguration) -> OtlpExporter

internal class CheckoutKitTelemetry(
    sdkVersion: String,
    context: Context,
    product: TelemetryProduct = TelemetryProduct.CheckoutKit,
    platform: TelemetryPlatform = TelemetryPlatform.Android,
    transport: TelemetryTransport = HttpTelemetryTransport(),
    exporterFactory: OtlpExporterFactory? = null,
) {
    private val exporter = CheckoutKitTelemetryConfiguration(
        sdkVersion = sdkVersion,
        product = product,
        platform = platform,
        buildType = TelemetryBuildType.fromContext(context),
    ).let { configuration ->
        exporterFactory?.invoke(configuration) ?: OtlpExporter(configuration, transport = transport)
    }

    fun start(): Unit = exporter.start()

    fun recordError(metric: TelemetryErrorMetric): Unit = exporter.recordError(metric)

    fun recordProtocolDecodeError(metric: TelemetryProtocolDecodeErrorMetric): Unit =
        exporter.recordProtocolDecodeError(metric)

    fun recordConfirmationReached(metric: TelemetryConfirmationReachedMetric): Unit =
        exporter.recordConfirmationReached(metric)

    fun recordNavigationRetry(metric: TelemetryNavigationRetryMetric): Unit =
        exporter.recordNavigationRetry(metric)

    fun recordNavigationDuration(metric: TelemetryNavigationDurationMetric): Unit =
        exporter.recordNavigationDuration(metric)

    fun recordReadyDuration(metric: TelemetryReadyDurationMetric): Unit =
        exporter.recordReadyDuration(metric)

    fun flush(completion: (Boolean) -> Unit = {}): Unit = exporter.flush(completion)

    fun shutdown(
        discardPending: Boolean = false,
        completion: (Boolean) -> Unit = {},
    ): Unit = exporter.shutdown(discardPending, completion)

    companion object {
        const val PRODUCTION_ENDPOINT: String =
            "https://otlp-http-production.shopifysvc.com/v1/metrics"
    }
}

private const val DEFAULT_EXPORT_INTERVAL_MILLIS = 60_000L
private const val DEFAULT_MAX_PENDING_MEASUREMENTS = 128
