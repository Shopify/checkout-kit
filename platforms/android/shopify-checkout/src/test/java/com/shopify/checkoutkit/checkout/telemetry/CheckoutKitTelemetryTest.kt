package com.shopify.checkoutkit.checkout.telemetry

import com.shopify.checkoutkit.internal.telemetry.CheckoutKitTelemetry
import com.shopify.checkoutkit.internal.telemetry.CheckoutKitTelemetryConfiguration
import com.shopify.checkoutkit.internal.telemetry.OtlpExporter
import com.shopify.checkoutkit.internal.telemetry.TelemetryBuildType
import com.shopify.checkoutkit.internal.telemetry.TelemetryConfirmationReachedMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryDecodeFailureType
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorCategory
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorCode
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorReason
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorStage
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationDurationMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationDurationResult
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryReason
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryResult
import com.shopify.checkoutkit.internal.telemetry.TelemetryPlatform
import com.shopify.checkoutkit.internal.telemetry.TelemetryProduct
import com.shopify.checkoutkit.internal.telemetry.TelemetryProtocolDecodeErrorMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryProtocolMethod
import com.shopify.checkoutkit.internal.telemetry.TelemetryReadyDurationMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryReadyDurationResult
import com.shopify.checkoutkit.internal.telemetry.TelemetryTransport
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class CheckoutKitTelemetryTest {
    @Test
    fun `aggregates counters with closed attributes`() {
        val request = RecordedRequest()
        val times = ArrayDeque(listOf(1_000_000L, 2_000_000L))
        val executor = Executors.newSingleThreadScheduledExecutor()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(
                sdkVersion = "1.2.3",
                product = TelemetryProduct.AcceleratedCheckouts,
                platform = TelemetryPlatform.ReactNativeAndroid,
                buildType = TelemetryBuildType.Development,
            ),
            clock = { times.removeFirst() },
            transport = TelemetryTransport { endpoint, body ->
                request.endpoint = endpoint
                request.body = body
                true
            },
            executor = executor,
        )
        val metric = TelemetryErrorMetric(
            TelemetryErrorCategory.Protocol,
            TelemetryErrorStage.Message,
            TelemetryErrorCode.TerminalError,
            retryable = false,
            isRetry = true,
            reason = TelemetryErrorReason.CartExpired,
        )

        telemetry.recordError(metric)
        telemetry.recordError(metric)
        val result = flush(telemetry)

        assertThat(result).isTrue()
        assertThat(request.endpoint).isEqualTo(CheckoutKitTelemetry.PRODUCTION_ENDPOINT)
        assertThat(request.body).contains("\"checkout_kit_error\"")
        assertThat(request.body).contains("\"asInt\":\"2\"")
        assertThat(request.body).contains(
            "\"key\":\"build_type\",\"value\":{\"stringValue\":\"development\"}",
            "\"key\":\"code\",\"value\":{\"stringValue\":\"terminal_error\"}",
            "\"key\":\"reason\",\"value\":{\"stringValue\":\"cart_expired\"}",
            "\"key\":\"service.name\",\"value\":{\"stringValue\":\"checkout-kit\"}",
            "\"key\":\"service.version\",\"value\":{\"stringValue\":\"1.2.3\"}",
            "\"key\":\"telemetry.sdk.language\",\"value\":{\"stringValue\":\"java\"}",
            "\"key\":\"telemetry.sdk.name\",\"value\":{\"stringValue\":\"checkout-kit-telemetry\"}",
            "\"key\":\"telemetry.sdk.version\",\"value\":{\"stringValue\":\"1.2.3\"}",
            "\"key\":\"platform\",\"value\":{\"stringValue\":\"react-native-android\"}",
            "\"key\":\"product\",\"value\":{\"stringValue\":\"accelerated_checkouts\"}",
            "\"key\":\"is_retry\",\"value\":{\"boolValue\":true}",
        )
        assertThat(request.body).doesNotContain("\"key\":\"integration\"")
        assertThat(request.body).doesNotContain("checkoutUrl", "error.message")
        executor.shutdownNow()
    }

    @Test
    fun `bounds pending measurements and isolates export failure`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val exportAttempts = AtomicInteger()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(
                sdkVersion = "1.2.3",
                maxPendingMeasurements = 1,
            ),
            clock = { 1 },
            transport = TelemetryTransport { _, _ ->
                exportAttempts.incrementAndGet()
                error("unavailable")
            },
            executor = executor,
            exportClockMillis = { 1_000 },
        )

        telemetry.recordNavigationRetry(
            TelemetryNavigationRetryMetric(
                TelemetryNavigationRetryReason.Timeout,
                TelemetryNavigationRetryResult.Started,
            ),
        )
        telemetry.recordNavigationRetry(
            TelemetryNavigationRetryMetric(
                TelemetryNavigationRetryReason.Dns,
                TelemetryNavigationRetryResult.Failed,
            ),
        )

        assertThat(flush(telemetry)).isFalse()
        telemetry.recordNavigationRetry(
            TelemetryNavigationRetryMetric(
                TelemetryNavigationRetryReason.Timeout,
                TelemetryNavigationRetryResult.Failed,
            ),
        )
        assertThat(flush(telemetry)).isFalse()
        assertThat(exportAttempts).hasValue(1)
        executor.shutdownNow()
    }

    @Test
    fun `records finite non-negative durations only`() {
        val request = RecordedRequest()
        val executor = Executors.newSingleThreadScheduledExecutor()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = TelemetryTransport { _, body ->
                request.body = body
                true
            },
            executor = executor,
        )

        telemetry.recordNavigationDuration(
            TelemetryNavigationDurationMetric(Double.NaN, TelemetryNavigationDurationResult.Failure, false),
        )
        telemetry.recordNavigationDuration(
            TelemetryNavigationDurationMetric(450.0, TelemetryNavigationDurationResult.Success, false),
        )

        assertThat(flush(telemetry)).isTrue()
        assertThat(request.body).contains("\"count\":\"1\"", "\"sum\":450.0")
        executor.shutdownNow()
    }

    @Test
    fun `records finite non-negative ready durations only`() {
        val request = RecordedRequest()
        val executor = Executors.newSingleThreadScheduledExecutor()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = TelemetryTransport { _, body ->
                request.body = body
                true
            },
            executor = executor,
        )

        telemetry.recordReadyDuration(TelemetryReadyDurationMetric(-1.0, TelemetryReadyDurationResult.Ready, false))
        telemetry.recordReadyDuration(TelemetryReadyDurationMetric(450.0, TelemetryReadyDurationResult.NotReady, true))

        assertThat(flush(telemetry)).isTrue()
        assertThat(request.body).contains(
            "checkout_kit_ready_duration_ms",
            "\"stringValue\":\"not_ready\"",
            "\"count\":\"1\"",
            "\"sum\":450.0",
        )
        executor.shutdownNow()
    }

    @Test
    fun `shutdown bypasses export backoff`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val exportAttempts = AtomicInteger()
        val request = RecordedRequest()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            transport = TelemetryTransport { _, body ->
                request.body = body
                exportAttempts.incrementAndGet() > 1
            },
            executor = executor,
            exportClockMillis = { 1_000 },
        )
        val metric = TelemetryErrorMetric(
            TelemetryErrorCategory.Http,
            TelemetryErrorStage.Load,
            TelemetryErrorCode.Server,
            retryable = true,
        )
        telemetry.recordError(metric)
        assertThat(flush(telemetry)).isFalse()
        telemetry.recordError(metric)

        val latch = CountDownLatch(1)
        var result = false
        telemetry.shutdown {
            result = it
            latch.countDown()
        }

        assertThat(latch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(result).isTrue()
        assertThat(exportAttempts).hasValue(2)
        assertThat(request.body).contains("\"asInt\":\"2\"")
    }

    @Test
    fun `accepts methods added to the generated protocol catalog`() {
        val request = RecordedRequest()
        val executor = Executors.newSingleThreadScheduledExecutor()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            transport = TelemetryTransport { _, body ->
                request.body = body
                true
            },
            executor = executor,
        )

        telemetry.recordProtocolDecodeError(
            TelemetryProtocolDecodeErrorMetric(
                TelemetryProtocolMethod.fromMethod("ec.buyer.change"),
                TelemetryDecodeFailureType.Params,
            ),
        )

        assertThat(flush(telemetry)).isTrue()
        assertThat(request.body).contains("ec.buyer.change")
        executor.shutdownNow()
    }

    @Test
    fun `records confirmation pages reached with whether completion was received`() {
        val request = RecordedRequest()
        val executor = Executors.newSingleThreadScheduledExecutor()
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            transport = TelemetryTransport { _, body ->
                request.body = body
                true
            },
            executor = executor,
        )

        telemetry.recordConfirmationReached(TelemetryConfirmationReachedMetric(completionReceived = false))

        assertThat(flush(telemetry)).isTrue()
        assertThat(request.body).contains(
            "\"checkout_kit_confirmation_reached\"",
            "\"key\":\"completion_received\",\"value\":{\"boolValue\":false}",
        )
        executor.shutdownNow()
    }

    @Test
    fun `discard shutdown cancels transport and isolates later lifecycle calls`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val cancelled = AtomicBoolean()
        val transport = object : TelemetryTransport {
            override fun post(endpoint: String, body: String): Boolean {
                while (!cancelled.get()) Thread.yield()
                return false
            }

            override fun cancel() {
                cancelled.set(true)
            }
        }
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = transport,
            executor = executor,
        )
        telemetry.recordError(
            TelemetryErrorMetric(
                TelemetryErrorCategory.Http,
                TelemetryErrorStage.Load,
                TelemetryErrorCode.Server,
                retryable = true,
            ),
        )
        telemetry.flush()

        var shutdownResult = false
        telemetry.shutdown(discardPending = true) { shutdownResult = it }
        telemetry.start()

        assertThat(shutdownResult).isTrue()
        assertThat(cancelled).isTrue()
        assertThat(flush(telemetry)).isFalse()
        telemetry.shutdown { assertThat(it).isTrue() }
    }

    @Test
    fun `discard shutdown completes active and queued flush callbacks`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val cancelled = AtomicBoolean()
        val exportStarted = CountDownLatch(1)
        val transport = object : TelemetryTransport {
            override fun post(endpoint: String, body: String): Boolean {
                exportStarted.countDown()
                while (!cancelled.get()) Thread.yield()
                return false
            }

            override fun cancel() {
                cancelled.set(true)
            }
        }
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = transport,
            executor = executor,
        )
        telemetry.recordError(
            TelemetryErrorMetric(
                TelemetryErrorCategory.Http,
                TelemetryErrorStage.Load,
                TelemetryErrorCode.Server,
                retryable = true,
            ),
        )
        val activeFlushLatch = CountDownLatch(1)
        var activeFlushResult = true
        telemetry.flush {
            activeFlushResult = it
            activeFlushLatch.countDown()
        }
        assertThat(exportStarted.await(5, TimeUnit.SECONDS)).isTrue()

        val queuedFlushLatch = CountDownLatch(1)
        var queuedFlushResult = true
        telemetry.flush {
            queuedFlushResult = it
            queuedFlushLatch.countDown()
        }
        val shutdownLatch = CountDownLatch(1)
        var shutdownResult = false
        telemetry.shutdown(discardPending = true) {
            shutdownResult = it
            shutdownLatch.countDown()
        }

        assertThat(shutdownLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(activeFlushLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(queuedFlushLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(shutdownResult).isTrue()
        assertThat(activeFlushResult).isFalse()
        assertThat(queuedFlushResult).isFalse()
    }

    @Test
    fun `discard shutdown prevents upload after measurements are drained`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val postEntered = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        val uploadStarted = AtomicBoolean()
        val transport = object : TelemetryTransport {
            override fun post(endpoint: String, body: String): Boolean = error("unused")

            override fun post(endpoint: String, body: String, isCancelled: () -> Boolean): Boolean {
                postEntered.countDown()
                cancelled.await(5, TimeUnit.SECONDS)
                if (!isCancelled()) uploadStarted.set(true)
                return false
            }

            override fun cancel() {
                cancelled.countDown()
            }
        }
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = transport,
            executor = executor,
        )
        telemetry.recordError(
            TelemetryErrorMetric(
                TelemetryErrorCategory.Http,
                TelemetryErrorStage.Load,
                TelemetryErrorCode.Server,
                retryable = true,
            ),
        )
        val flushLatch = CountDownLatch(1)
        var flushResult = true
        telemetry.flush {
            flushResult = it
            flushLatch.countDown()
        }
        assertThat(postEntered.await(5, TimeUnit.SECONDS)).isTrue()

        val shutdownLatch = CountDownLatch(1)
        var shutdownResult = false
        telemetry.shutdown(discardPending = true) {
            shutdownResult = it
            shutdownLatch.countDown()
        }

        assertThat(shutdownLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(flushLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(shutdownResult).isTrue()
        assertThat(flushResult).isFalse()
        assertThat(uploadStarted).isFalse()
    }

    @Test
    fun `default transport cancellation state is scoped per exporter`() {
        val firstExecutor = Executors.newSingleThreadScheduledExecutor()
        val secondExecutor = Executors.newSingleThreadScheduledExecutor()
        val firstTelemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            executor = firstExecutor,
        )
        val secondTelemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            executor = secondExecutor,
        )

        try {
            assertThat(transportOf(firstTelemetry)).isNotSameAs(transportOf(secondTelemetry))
        } finally {
            firstExecutor.shutdownNow()
            secondExecutor.shutdownNow()
        }
    }

    @Test
    fun `queued flush respects backoff created by active export failure`() {
        val executor = Executors.newSingleThreadScheduledExecutor()
        val exportAttempts = AtomicInteger()
        val exportStarted = CountDownLatch(1)
        val releaseExport = CountDownLatch(1)
        val telemetry = OtlpExporter(
            configuration = CheckoutKitTelemetryConfiguration(sdkVersion = "1.2.3"),
            clock = { 1 },
            transport = TelemetryTransport { _, _ ->
                exportAttempts.incrementAndGet()
                exportStarted.countDown()
                releaseExport.await(5, TimeUnit.SECONDS)
                false
            },
            executor = executor,
            exportClockMillis = { 1_000 },
        )
        telemetry.recordError(
            TelemetryErrorMetric(
                TelemetryErrorCategory.Http,
                TelemetryErrorStage.Load,
                TelemetryErrorCode.Server,
                retryable = true,
            ),
        )
        val activeFlushLatch = CountDownLatch(1)
        var activeFlushResult = true
        telemetry.flush {
            activeFlushResult = it
            activeFlushLatch.countDown()
        }
        assertThat(exportStarted.await(5, TimeUnit.SECONDS)).isTrue()

        val queuedFlushLatch = CountDownLatch(1)
        var queuedFlushResult = true
        telemetry.flush {
            queuedFlushResult = it
            queuedFlushLatch.countDown()
        }
        releaseExport.countDown()

        assertThat(activeFlushLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(queuedFlushLatch.await(5, TimeUnit.SECONDS)).isTrue()
        assertThat(activeFlushResult).isFalse()
        assertThat(queuedFlushResult).isFalse()
        assertThat(exportAttempts).hasValue(1)
        executor.shutdownNow()
    }

    private fun flush(telemetry: OtlpExporter): Boolean {
        val latch = CountDownLatch(1)
        var result = false
        telemetry.flush {
            result = it
            latch.countDown()
        }
        assertThat(latch.await(5, TimeUnit.SECONDS)).isTrue()
        return result
    }

    private fun transportOf(telemetry: OtlpExporter): Any {
        val field = OtlpExporter::class.java.getDeclaredField("transport")
        field.isAccessible = true
        return requireNotNull(field.get(telemetry))
    }
}

private class RecordedRequest {
    @Volatile var endpoint: String? = null

    @Volatile var body: String? = null
}
