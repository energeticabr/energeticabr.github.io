import Capacitor
import UIKit

@objc(PowerBiPinchPlugin)
final class PowerBiPinchPlugin: CAPPlugin, CAPBridgedPlugin, UIGestureRecognizerDelegate {
    let identifier = "PowerBiPinchPlugin"
    let jsName = "PowerBiPinch"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setRegion", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearRegion", returnType: CAPPluginReturnPromise)
    ]

    private var session: String?
    private var region = CGRect.zero
    private var lastSampleTime: TimeInterval = 0
    private lazy var pinch: UIPinchGestureRecognizer = {
        let recognizer = UIPinchGestureRecognizer(target: self, action: #selector(pinchChanged(_:)))
        recognizer.delegate = self
        recognizer.cancelsTouchesInView = false
        recognizer.delaysTouchesBegan = false
        recognizer.delaysTouchesEnded = false
        return recognizer
    }()

    @objc func setRegion(_ call: CAPPluginCall) {
        guard let nextSession = call.getString("session"),
              let edges = call.getArray("edges", Double.self), edges.count == 4,
              edges.allSatisfy({ $0.isFinite }), edges[0] < edges[2], edges[1] < edges[3] else {
            call.reject("Invalid Power BI touch region")
            return
        }
        DispatchQueue.main.async {
            guard let webView = self.bridge?.webView else {
                call.reject("Power BI web view unavailable")
                return
            }
            self.pinch.isEnabled = false
            self.session = nextSession
            self.region = CGRect(x: edges[0], y: edges[1], width: edges[2] - edges[0], height: edges[3] - edges[1])
            if self.pinch.view == nil {
                webView.addGestureRecognizer(self.pinch)
            }
            self.pinch.isEnabled = true
            call.resolve()
        }
    }

    @objc func clearRegion(_ call: CAPPluginCall) {
        let previousSession = call.getString("session")
        DispatchQueue.main.async {
            if let previousSession, previousSession == self.session {
                self.session = nil
                self.pinch.view?.removeGestureRecognizer(self.pinch)
            }
            call.resolve()
        }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard session != nil, let view = gestureRecognizer.view, view.bounds.width > 0 else { return false }
        let point = touch.location(in: view)
        let width = view.bounds.width
        return region.contains(CGPoint(x: point.x / width, y: point.y / width))
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    @objc private func pinchChanged(_ gesture: UIPinchGestureRecognizer) {
        guard let session else { return }
        let phase: String
        switch gesture.state {
        case .began:
            phase = "start"
            lastSampleTime = ProcessInfo.processInfo.systemUptime
        case .changed:
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastSampleTime >= 0.032 else { return }
            lastSampleTime = now
            phase = "change"
        case .ended:
            phase = "end"
        case .cancelled, .failed:
            phase = "cancel"
        default:
            return
        }
        notifyListeners("pinch", data: ["session": session, "phase": phase, "scale": Double(gesture.scale)])
    }
}
