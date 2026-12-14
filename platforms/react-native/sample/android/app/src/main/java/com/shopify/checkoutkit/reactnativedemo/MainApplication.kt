package com.shopify.checkoutkit.reactnativedemo

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.shopify.checkoutkit.reactnativedemo.e2e.E2EPreloadDiagnosticsPackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
        context = applicationContext,
        packageList = PackageList(this).packages + E2EPreloadDiagnosticsPackage(),
        jsBundleAssetPath = "CheckoutKitReactNativeDemo.android.bundle",
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
