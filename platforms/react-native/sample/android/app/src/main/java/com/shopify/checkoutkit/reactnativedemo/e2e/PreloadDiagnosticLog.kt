package com.shopify.checkoutkit.reactnativedemo.e2e

import android.util.Log
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A preload message that Checkout Kit logs, which the sample's preload markers count. */
enum class PreloadDiagnostic(val eventValue: String, private val message: String) {
    /** The kit presented a preloaded checkout from its cache. */
    CACHE_HIT("cacheHit", "Returning cached preloaded WebView."),

    /** The kit held a presented checkout's preload state until checkout is dismissed. */
    STATE_HELD("stateHeld", "Holding preload state until checkout is dismissed."),
    ;

    companion object {
        /** Must stay in step with the messages of the SDK version that the sample resolves. */
        fun from(line: String): PreloadDiagnostic? = entries.firstOrNull { line.contains(it.message) }
    }
}

/**
 * Reads the preload diagnostics from this app's own Logcat, where the kit writes them at log level
 * `debug`, which the sample sets. The kit's log sink is internal, so the Kotlin sample reads them
 * the same way.
 */
class PreloadDiagnosticLog(private val report: (PreloadDiagnostic) -> Unit) {
    private var logcat: Process? = null

    /** Starts to read the lines written from now on. Later calls change nothing. */
    @Synchronized
    fun start() {
        if (logcat != null) return

        val since = SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US).format(Date())
        val process = ProcessBuilder(
            "logcat",
            "-T",
            since,
            "--pid=${android.os.Process.myPid()}",
            "$SDK_LOG_TAG:D",
            "*:S",
        ).redirectErrorStream(true).start()
        logcat = process

        Thread({
            try {
                process.inputStream.bufferedReader().useLines { lines ->
                    lines.mapNotNull { PreloadDiagnostic.from(it) }.forEach(report)
                }
            } catch (error: java.io.IOException) {
                // Stopping the process closes the stream; anything else means no markers.
                Log.e(LOG_TAG, "Stopped reading the preload diagnostics", error)
            }
        }, LOG_TAG).apply {
            isDaemon = true
            start()
        }
    }

    @Synchronized
    fun stop() {
        logcat?.destroy()
        logcat = null
    }

    private companion object {
        /** Must stay in step with the tag of the SDK's preload cache. */
        const val SDK_LOG_TAG = "PreloadCache"
        const val LOG_TAG = "E2EPreloadDiagnostics"
    }
}
