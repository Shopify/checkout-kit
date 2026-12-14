@testable import CheckoutKitSwiftDemo
import XCTest

@MainActor
class E2EControllerTests: XCTestCase {
    func testIgnoresLinksThatAreNotControlLinks() async {
        let target = E2ECommandTargetSpy()

        let handled = await E2EController(target: target).handle(url: "https://example.com/cart")

        XCTAssertFalse(handled)
        XCTAssertEqual(target.calls, [])
    }

    func testReportsAParseFailure() async {
        let target = E2ECommandTargetSpy()

        let handled = await handle("/teleport", target)

        XCTAssertTrue(handled)
        XCTAssertEqual(target.calls, ["report(Unsupported e2e command)"])
    }

    func testResetsTheCart() async {
        let target = E2ECommandTargetSpy()

        let handled = await handle("/reset", target)

        XCTAssertTrue(handled)
        XCTAssertEqual(target.calls, ["resetCart"])
    }

    func testSeedsTheCartFromAVariantId() async {
        let target = E2ECommandTargetSpy()

        await handle("/cart?variantId=gid://shopify/ProductVariant/1&quantity=3&buyerIdentityMode=hardcoded", target)

        XCTAssertEqual(target.calls, [
            "selectBuyerIdentityMode(hardcoded)",
            "resetCart",
            "addCartLine(gid://shopify/ProductVariant/1, 3)",
            "showCart"
        ])
    }

    func testSeedsTheCartFromAProductIndex() async {
        let target = E2ECommandTargetSpy()

        await handle("/cart?productIndex=2", target)

        XCTAssertEqual(target.calls, [
            "resetCart",
            "variantId(atProductIndex: 2)",
            "addCartLine(variant-2, 1)",
            "showCart"
        ])
    }

    func testSelectsTheBuyerIdentityModeBeforeSeedingBecauseSelectingItResetsTheCart() async {
        let target = E2ECommandTargetSpy()

        await handle("/cart?productIndex=0&buyerIdentityMode=guest", target)

        XCTAssertEqual(target.calls.first, "selectBuyerIdentityMode(guest)")
    }

    func testReportsASeedFailureAndDoesNotShowTheCart() async {
        let target = E2ECommandTargetSpy()
        target.variantIdError = E2EControllerError.productIndexOutOfRange(9)

        await handle("/cart?productIndex=9", target)

        XCTAssertEqual(target.calls, [
            "resetCart",
            "variantId(atProductIndex: 9)",
            "report(No product at index 9)"
        ])
    }

    func testReportsThatSignInIsNotImplemented() async {
        let target = E2ECommandTargetSpy()

        await handle("/signIn", target)

        XCTAssertEqual(target.calls, ["report(signIn is not implemented yet)"])
    }

    func testPresentsTheStandInCheckout() async {
        let target = E2ECommandTargetSpy()

        await handle("/standIn?scenario=start&port=9001", target)

        XCTAssertEqual(target.calls, ["presentCheckout(https://localhost:9001/checkout?scenario=start)"])
    }

    func testPreloadsTheStandInCheckout() async {
        let target = E2ECommandTargetSpy()

        await handle("/preloadStandIn?cart=second", target)

        XCTAssertEqual(target.calls, ["preloadCheckout(https://localhost:8456/checkout?scenario=ready&cart=second)"])
    }

    func testClearsThePreloadAndTurnsPreloadingOff() async {
        let target = E2ECommandTargetSpy()

        await handle("/clearPreload", target)
        await handle("/preloading?enabled=false", target)

        XCTAssertEqual(target.calls, ["clearPreload", "setPreloadingEnabled(false)"])
    }

    func testConfiguresTheKitBeforeItPresentsTheStandInCheckout() async {
        let target = E2ECommandTargetSpy()

        await handle("/standIn?appearance=storefront&title=Sheet&allowedOrigins=https://example.test", target)

        XCTAssertEqual(target.calls, [
            "configureCheckout(storefront, Sheet, https://example.test)",
            "presentCheckout(https://localhost:8456/checkout?scenario=ready)"
        ])
    }

    func testSerializesConcurrentHandleCallsSoTheSecondDoesNotStartUntilTheFirstFinishes() async {
        let target = E2ECommandTargetSpy()
        let controller = E2EController(target: target)
        let firstResetStarted = Gate()
        let releaseFirstReset = Gate()
        target.onResetCart = {
            await firstResetStarted.open()
            await releaseFirstReset.wait()
        }

        let first = Task { await controller.handle(url: "com.shopify.checkoutkit.swiftdemo://e2e/reset") }
        await firstResetStarted.wait()

        let second = Task { await controller.handle(url: "com.shopify.checkoutkit.swiftdemo://e2e/reset") }
        try? await Task.sleep(nanoseconds: 10_000_000)

        XCTAssertEqual(target.calls, ["resetCart"])

        await releaseFirstReset.open()
        _ = await first.value
        _ = await second.value

        XCTAssertEqual(target.calls, ["resetCart", "resetCart"])
    }

    @discardableResult
    private func handle(_ path: String, _ target: E2ECommandTargetSpy) async -> Bool {
        await E2EController(target: target).handle(url: "com.shopify.checkoutkit.swiftdemo://e2e\(path)")
    }
}

private actor Gate {
    private var isOpen = false
    private var continuation: CheckedContinuation<Void, Never>?

    func open() {
        isOpen = true
        continuation?.resume()
        continuation = nil
    }

    func wait() async {
        if isOpen {
            return
        }
        await withCheckedContinuation { continuation = $0 }
    }
}

@MainActor
private class E2ECommandTargetSpy: E2ECommandTarget {
    var calls: [String] = []
    var variantIdError: Error?
    var addCartLineError: Error?
    var onResetCart: (() async -> Void)?

    func selectBuyerIdentityMode(_ mode: BuyerIdentityMode) async {
        calls.append("selectBuyerIdentityMode(\(mode.rawValue))")
    }

    func resetCart() async {
        calls.append("resetCart")
        await onResetCart?()
    }

    func variantId(atProductIndex index: Int) async throws -> String {
        calls.append("variantId(atProductIndex: \(index))")

        if let variantIdError {
            throw variantIdError
        }

        return "variant-\(index)"
    }

    func addCartLine(variantId: String, quantity: Int) async throws {
        calls.append("addCartLine(\(variantId), \(quantity))")

        if let addCartLineError {
            throw addCartLineError
        }
    }

    func showCart() async {
        calls.append("showCart")
    }

    func configureCheckout(_ settings: E2EControlLink.CheckoutSettings) async {
        let values = [settings.appearance?.rawValue, settings.title, settings.allowedOrigins?.joined(separator: " ")]

        calls.append("configureCheckout(\(values.map { $0 ?? "nil" }.joined(separator: ", ")))")
    }

    func presentCheckout(url: URL) async {
        calls.append("presentCheckout(\(url.absoluteString))")
    }

    func preloadCheckout(url: URL) async {
        calls.append("preloadCheckout(\(url.absoluteString))")
    }

    func clearPreload() async {
        calls.append("clearPreload")
    }

    func setPreloadingEnabled(_ enabled: Bool) async {
        calls.append("setPreloadingEnabled(\(enabled))")
    }

    func report(failure message: String) async {
        calls.append("report(\(message))")
    }
}
