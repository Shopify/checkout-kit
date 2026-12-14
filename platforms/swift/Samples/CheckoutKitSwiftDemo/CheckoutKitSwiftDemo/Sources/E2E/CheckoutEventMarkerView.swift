import UIKit

/// Shows each ``CheckoutEventLog`` identifier as a 1 point accessibility element on the window,
/// so a flow finds it on whichever screen the app shows once checkout closes.
///
/// It takes no touches and draws nothing.
@MainActor
final class CheckoutEventMarkerView: UIView {
    private static let tag = 0xE2E0

    /// Adds the view to the window once, and keeps it on top as events arrive.
    static func install(in window: UIWindow, log: CheckoutEventLog = .shared) {
        guard window.viewWithTag(tag) == nil else { return }

        let view = CheckoutEventMarkerView()
        view.tag = tag
        window.addSubview(view)

        log.onChange = { [weak view, weak window] markers in
            guard let view, let window else { return }
            view.show(markers)
            window.bringSubviewToFront(view)
        }
        view.show(log.markers)
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateFrame()
    }

    override func layoutSubviews() {
        super.layoutSubviews()

        for (index, element) in subviews.enumerated() {
            element.frame = CGRect(x: CGFloat(index * 2 + 1), y: 0, width: 1, height: 1)
        }
    }

    private func show(_ markers: [String]) {
        subviews.forEach { $0.removeFromSuperview() }

        for marker in markers {
            let element = UIView()
            element.isAccessibilityElement = true
            element.accessibilityIdentifier = marker
            addSubview(element)
        }

        updateFrame()
        setNeedsLayout()
    }

    /// Places the row of elements just below the status bar, a point apart so none hides another.
    private func updateFrame() {
        let top = window?.safeAreaInsets.top ?? 0
        frame = CGRect(x: 0, y: top, width: CGFloat(subviews.count * 2 + 1), height: 1)
    }
}
