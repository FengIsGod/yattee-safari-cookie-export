import Foundation

// Xcode 27.2 writes project.xcproj as JSON with comments and trailing commas.
let file = URL(fileURLWithPath: CommandLine.arguments[1])
let data = try Data(contentsOf: file)
guard var project = try JSONSerialization.jsonObject(with: data, options: .json5Allowed) as? [String: Any],
      var targets = project["targets"] as? [[String: Any]] else {
    fatalError("Unrecognized Xcode project format")
}
let environment = ProcessInfo.processInfo.environment
for (product, bundleKey, profileKey) in [
    ("application", "IOS_APP_BUNDLE_ID", "APP_PROFILE_UUID"),
    ("app-extension", "IOS_EXTENSION_BUNDLE_ID", "EXTENSION_PROFILE_UUID")
] {
    let matches = targets.indices.filter { targets[$0]["product-type"] as? String == product }
    guard matches.count == 1, let index = matches.first, let bundleID = environment[bundleKey] else {
        fatalError("Expected one configured target for \(product)")
    }
    var overrides = ["PRODUCT_BUNDLE_IDENTIFIER": bundleID, "IPHONEOS_DEPLOYMENT_TARGET": "27.2.1"]
    guard let version = environment["EXTENSION_VERSION"] else { fatalError("Missing EXTENSION_VERSION") }
    overrides["MARKETING_VERSION"] = version
    overrides["CURRENT_PROJECT_VERSION"] = version
    if let profile = environment[profileKey], let team = environment["IOS_TEAM_ID"] {
        targets[index]["legacy-provisioning-style"] = "manual"
        overrides["CODE_SIGN_STYLE"] = "Manual"
        overrides["DEVELOPMENT_TEAM"] = team
        overrides["CODE_SIGN_IDENTITY"] = "Apple Distribution"
        overrides["PROVISIONING_PROFILE_SPECIFIER"] = profile
    }
    var settings = targets[index]["build-settings"] as? [String: Any] ?? [:]
    for (name, value) in overrides {
        for key in settings.keys.filter({ $0.hasPrefix(name + "[") }) {
            settings[key] = value
        }
        settings[name] = value
    }
    targets[index]["build-settings"] = settings
}
project["targets"] = targets
try JSONSerialization.data(withJSONObject: project, options: [.prettyPrinted, .sortedKeys])
    .write(to: file, options: .atomic)
