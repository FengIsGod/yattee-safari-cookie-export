require "xcodeproj"

project = Xcodeproj::Project.open(ARGV.fetch(0))
targets = {
  "com.apple.product-type.application" => [ENV.fetch("IOS_APP_BUNDLE_ID"), ENV["APP_PROFILE_UUID"]],
  "com.apple.product-type.app-extension" => [ENV.fetch("IOS_EXTENSION_BUNDLE_ID"), ENV["EXTENSION_PROFILE_UUID"]]
}

targets.each do |product_type, (bundle_id, profile_uuid)|
  matches = project.targets.select { |target| target.product_type == product_type }
  abort "Expected one target for #{product_type}, found #{matches.length}." unless matches.length == 1

  target = matches.first
  attributes = project.root_object.attributes.fetch("TargetAttributes", {}).fetch(target.uuid, nil)
  attributes["ProvisioningStyle"] = "Manual" if attributes && profile_uuid
  target.build_configurations.each do |configuration|
    settings = configuration.build_settings
    settings["PRODUCT_BUNDLE_IDENTIFIER"] = bundle_id
    settings["IPHONEOS_DEPLOYMENT_TARGET"] = "27.2.1"

    settings["MARKETING_VERSION"] = settings["CURRENT_PROJECT_VERSION"] = ENV.fetch("EXTENSION_VERSION")

    next unless profile_uuid

    settings["CODE_SIGN_STYLE"] = "Manual"
    settings["DEVELOPMENT_TEAM"] = ENV.fetch("IOS_TEAM_ID")
    settings["CODE_SIGN_IDENTITY"] = "Apple Distribution"
    settings["CODE_SIGN_IDENTITY[sdk=iphoneos*]"] = "Apple Distribution"
    settings["PROVISIONING_PROFILE_SPECIFIER"] = profile_uuid
  end
end

project.save
