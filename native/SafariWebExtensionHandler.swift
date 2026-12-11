import Foundation
import SafariServices
import Security
import OSLog

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private let log = Logger(subsystem: "yattee.cookie.export", category: "extension")
    private let events: Set<String> = [
        "api.GET", "api.POST", "api.DELETE", "permission.denied",
        "permission.parentAllowed", "permission.parentMissing", "permission.pageAllowed", "permission.pageMissing",
        "read.empty", "read.filtered", "read.ready", "read.incomplete", "read.failed",
        "sync.validated", "sync.unverified", "sync.cleanupPending", "sync.failed"
    ]
    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "yattee-cookie-export",
            kSecAttrAccount as String: "verified-server-login"
        ]
    }

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: handle(message)]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    private func handle(_ message: [String: Any]) -> [String: Any] {
        switch message["action"] as? String {
        case "diagnostic":
            guard let event = message["event"] as? String, events.contains(event),
                  let status = message["status"] as? Int,
                  status == 0 || (100...599).contains(status)
            else { return ["ok": false] }
            log.notice("YatteeCookieExport \(event, privacy: .public) status=\(status, privacy: .public)")
            return ["ok": true]
        case "load":
            var lookup = query
            lookup[kSecReturnData as String] = true
            lookup[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?
            let status = SecItemCopyMatching(lookup as CFDictionary, &result)
            log.notice("YatteeCookieExport keychain.load status=\(status, privacy: .public)")
            if status == errSecItemNotFound { return ["ok": true] }
            guard status == errSecSuccess, let data = result as? Data,
                  let record = (try? JSONSerialization.jsonObject(with: data)) as? [String: String]
            else { return ["ok": false] }
            return ["ok": true, "record": record]
        case "save":
            guard let address = message["address"] as? String,
                  let username = message["username"] as? String,
                  let password = message["password"] as? String,
                  !address.isEmpty, !username.isEmpty, !password.isEmpty,
                  let data = try? JSONSerialization.data(withJSONObject: [
                    "address": address, "username": username, "password": password
                  ])
            else { return ["ok": false] }
            let attributes = [kSecValueData as String: data]
            var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                var entry = query
                entry[kSecValueData as String] = data
                entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
                status = SecItemAdd(entry as CFDictionary, nil)
                if status == errSecDuplicateItem {
                    status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
                }
            }
            log.notice("YatteeCookieExport keychain.save status=\(status, privacy: .public)")
            return ["ok": status == errSecSuccess]
        case "forget":
            let status = SecItemDelete(query as CFDictionary)
            log.notice("YatteeCookieExport keychain.forget status=\(status, privacy: .public)")
            return ["ok": status == errSecSuccess || status == errSecItemNotFound]
        default:
            return ["ok": false]
        }
    }
}
