#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

// Exposes E2EPreloadDiagnostics.swift to JavaScript as NativeModules.E2EPreloadDiagnostics.
@interface RCT_EXTERN_MODULE(E2EPreloadDiagnostics, RCTEventEmitter)

RCT_EXTERN_METHOD(start:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)

@end
