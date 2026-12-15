package com.shopify.checkoutkit.reactnativedemo.e2e

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/**
 * Sends each preload diagnostic that Checkout Kit logs to the sample's E2E code, which counts it
 * in the preload markers. The React Native API does not report these.
 */
class E2EPreloadDiagnosticsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val log = PreloadDiagnosticLog { diagnostic ->
        reactApplicationContext.emitDeviceEvent(EVENT_NAME, diagnostic.eventValue)
    }

    override fun getName(): String = NAME

    /** Starts to read the diagnostics, then resolves. JavaScript listens before it calls this. */
    @ReactMethod
    fun start(promise: Promise) {
        log.start()
        promise.resolve(null)
    }

    /** `NativeEventEmitter` calls this on Android. The module sends its events in any case. */
    @ReactMethod
    @Suppress("UNUSED_PARAMETER")
    fun addListener(eventName: String) {
    }

    /** `NativeEventEmitter` calls this on Android. The module sends its events in any case. */
    @ReactMethod
    @Suppress("UNUSED_PARAMETER")
    fun removeListeners(count: Double) {
    }

    override fun invalidate() {
        log.stop()
        super.invalidate()
    }

    companion object {
        const val NAME = "E2EPreloadDiagnostics"

        /** Must stay in step with `PRELOAD_DIAGNOSTIC_EVENT` in `src/e2e/preloadDiagnostics.ts`. */
        const val EVENT_NAME = "E2EPreloadDiagnostic"
    }
}

/** Registers [E2EPreloadDiagnosticsModule], a native module that is not a TurboModule. */
class E2EPreloadDiagnosticsPackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == E2EPreloadDiagnosticsModule.NAME) E2EPreloadDiagnosticsModule(reactContext) else null

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
        mapOf(
            E2EPreloadDiagnosticsModule.NAME to ReactModuleInfo(
                name = E2EPreloadDiagnosticsModule.NAME,
                className = E2EPreloadDiagnosticsModule::class.java.name,
                canOverrideExistingModule = false,
                needsEagerInit = false,
                isCxxModule = false,
                isTurboModule = false,
            ),
        )
    }
}
