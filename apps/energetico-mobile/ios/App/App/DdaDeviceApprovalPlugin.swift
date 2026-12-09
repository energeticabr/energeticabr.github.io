import Capacitor
import CryptoKit
import Foundation
import LocalAuthentication
import Security

@objc(DdaDeviceApprovalPlugin)
final class DdaDeviceApprovalPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "DdaDeviceApprovalPlugin"
    let jsName = "DdaDeviceApproval"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "publicKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sign", returnType: CAPPluginReturnPromise)
    ]

    private typealias SigningKey = SecureEnclave.P256.Signing.PrivateKey

    private enum DeviceKeyError: Error {
        case unavailable
        case notRegistered
        case biometricsChanged
        case keychain(OSStatus)
    }

    private struct KeyRecord: Codable {
        let keyData: Data
        let biometricState: Data?
        let osMajorVersion: Int
    }

    private let operations = DispatchQueue(label: "br.com.energetica.energetico.dda-device-approval")
    private let keychainQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "br.com.energetica.energetico.dda-device-approval",
        kSecAttrAccount as String: "signing-key-v1"
    ]

    @objc func publicKey(_ call: CAPPluginCall) {
        let recoverInvalidated = call.getBool("recoverInvalidated") == true
        operations.async {
            do {
                let (key, _) = try self.loadKey(createIfMissing: true, recoverInvalidated: recoverInvalidated)
                call.resolve(["publicKey": key.publicKey.derRepresentation.base64EncodedString()])
            } catch {
                call.reject("Não foi possível acessar a chave deste iPhone. Verifique o código de bloqueio e a biometria.",
                            "DDA_DEVICE_KEY_UNAVAILABLE")
            }
        }
    }

    @objc func sign(_ call: CAPPluginCall) {
        guard let message = call.getString("message"), message.utf8.count <= 96,
              let reason = call.getString("reason"), reason.utf16.count <= 200,
              let prompt = Self.prompt(for: message, reason: reason) else {
            call.reject("Pedido de autorização do boleto inválido.", "DDA_DEVICE_INVALID_REQUEST")
            return
        }

        operations.async {
            let context = LAContext()
            context.localizedReason = prompt
            context.localizedFallbackTitle = ""
            context.touchIDAuthenticationAllowableReuseDuration = 0
            defer { context.invalidate() }
            guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
                call.reject("Ative ou desbloqueie o Face ID ou Touch ID para autorizar boletos.",
                            "DDA_DEVICE_BIOMETRICS_UNAVAILABLE")
                return
            }
            do {
                let state = Self.biometricState(context)
                let (key, record) = try self.loadKey(context: context, biometricState: state)
                let signature = try key.signature(for: Data(message.utf8))
                self.refreshBiometricState(record, state: state)
                call.resolve(["signature": signature.derRepresentation.base64EncodedString()])
            } catch DeviceKeyError.biometricsChanged {
                call.reject("A biometria deste iPhone mudou. Cadastre o aparelho novamente.",
                            "DDA_DEVICE_KEY_INVALIDATED")
            } catch DeviceKeyError.notRegistered {
                call.reject("Cadastre este iPhone para autorizar agendamentos.", "DDA_DEVICE_KEY_UNAVAILABLE")
            } catch {
                call.reject("A biometria não confirmou a operação neste iPhone.", "DDA_DEVICE_AUTH_FAILED")
            }
        }
    }

    private static func prompt(for message: String, reason: String) -> String? {
        if matches(message, prefix: "energetico-dda-enroll:v1:", hexLength: 64) {
            return "Cadastre este iPhone para autorizar agendamentos de boletos."
        }
        guard matches(message, prefix: "energetico-dda-schedule:v1:", hexLength: 32) else {
            return nil
        }
        let details = reason.trimmingCharacters(in: .whitespaces)
        guard !details.isEmpty,
              details.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil else {
            return nil
        }
        return "Autorize o agendamento deste boleto. " + details
    }

    private static func matches(_ message: String, prefix: String, hexLength: Int) -> Bool {
        guard message.hasPrefix(prefix) else { return false }
        let suffix = message.utf8.dropFirst(prefix.utf8.count)
        return suffix.count == hexLength && suffix.allSatisfy { byte in
            (48...57).contains(byte) || (97...102).contains(byte)
        }
    }

    private static var osMajorVersion: Int {
        ProcessInfo.processInfo.operatingSystemVersion.majorVersion
    }

    private static func biometricState(_ context: LAContext) -> Data? {
        if #available(iOS 18.0, *) {
            return context.domainState.biometry.stateHash
        }
        return context.evaluatedPolicyDomainState
    }

    private func loadKey(
        context: LAContext? = nil,
        biometricState: Data? = nil,
        createIfMissing: Bool = false,
        recoverInvalidated: Bool = false
    ) throws -> (SigningKey, KeyRecord) {
        guard SecureEnclave.isAvailable else { throw DeviceKeyError.unavailable }

        var query = keychainQuery
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess, let keyData = result as? Data {
            let record = try JSONDecoder().decode(KeyRecord.self, from: keyData)
            var currentState = biometricState
            if recoverInvalidated {
                let recoveryContext = LAContext()
                if recoveryContext.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) {
                    currentState = Self.biometricState(recoveryContext)
                }
            }
            // Across major OS upgrades the state value can change without biometric re-enrollment.
            if record.osMajorVersion == Self.osMajorVersion,
               let previousState = record.biometricState, let currentState, previousState != currentState {
                if recoverInvalidated {
                    return try createKey(state: currentState, replacing: true)
                }
                throw DeviceKeyError.biometricsChanged
            }
            return (try SigningKey(dataRepresentation: record.keyData, authenticationContext: context), record)
        }
        guard status == errSecItemNotFound else { throw DeviceKeyError.keychain(status) }
        guard createIfMissing else { throw DeviceKeyError.notRegistered }

        let initialContext = LAContext()
        guard initialContext.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            throw DeviceKeyError.unavailable
        }
        return try createKey(state: Self.biometricState(initialContext), replacing: false)
    }

    private func createKey(state: Data?, replacing: Bool) throws -> (SigningKey, KeyRecord) {
        guard let accessControl = SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil
        ) else {
            throw DeviceKeyError.unavailable
        }

        let key = try SigningKey(accessControl: accessControl)
        // CryptoKit's representation is tied to this Secure Enclave and contains no exportable private key.
        let record = KeyRecord(keyData: key.dataRepresentation, biometricState: state, osMajorVersion: Self.osMajorVersion)
        let value = try JSONEncoder().encode(record)
        if replacing {
            try updateKeychainRecord(value)
        } else {
            var attributes = keychainQuery
            attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
            attributes[kSecValueData as String] = value
            let status = SecItemAdd(attributes as CFDictionary, nil)
            if status == errSecDuplicateItem {
                return try loadKey()
            }
            guard status == errSecSuccess else { throw DeviceKeyError.keychain(status) }
        }
        return (key, record)
    }

    private func refreshBiometricState(_ record: KeyRecord, state: Data?) {
        guard let state, record.osMajorVersion != Self.osMajorVersion || record.biometricState == nil else { return }
        // Successful signing proves the existing key still works after the OS or state API changed.
        let updated = KeyRecord(keyData: record.keyData, biometricState: state, osMajorVersion: Self.osMajorVersion)
        if let value = try? JSONEncoder().encode(updated) {
            try? updateKeychainRecord(value)
        }
    }

    private func updateKeychainRecord(_ value: Data) throws {
        let attributes = [kSecValueData as String: value]
        let status = SecItemUpdate(keychainQuery as CFDictionary, attributes as CFDictionary)
        guard status == errSecSuccess else { throw DeviceKeyError.keychain(status) }
    }
}
