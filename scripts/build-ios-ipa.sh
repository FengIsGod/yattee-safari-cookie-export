#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo="$PWD"
app_name="Yattee Cookie Export"
export EXTENSION_VERSION
EXTENSION_VERSION="$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')"
signing="${SIGNING_MODE:-unsigned}"
export IOS_APP_BUNDLE_ID="${IOS_APP_BUNDLE_ID:-}"
if [[ "$signing" == "ad-hoc" ]]; then
  : "${IOS_TEAM_ID:?Set the IOS_TEAM_ID repository variable.}"
  : "${IOS_APP_BUNDLE_ID:?Set the IOS_APP_BUNDLE_ID repository variable.}"
  : "${IOS_CERTIFICATE_PASSWORD:?Set the IOS_CERTIFICATE_PASSWORD repository secret.}"
elif [[ "$signing" != "unsigned" ]]; then
  echo "SIGNING_MODE must be unsigned or ad-hoc." >&2
  exit 1
fi
export IOS_APP_BUNDLE_ID="${IOS_APP_BUNDLE_ID:-com.example.yatteecookieexport}"
export IOS_EXTENSION_BUNDLE_ID="${IOS_EXTENSION_BUNDLE_ID:-${IOS_APP_BUNDLE_ID}.Extension}"
if [[ "$IOS_EXTENSION_BUNDLE_ID" != "$IOS_APP_BUNDLE_ID".* ]]; then
  echo "The extension bundle ID must start with the app bundle ID followed by a dot." >&2
  exit 1
fi

work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/yattee-ios.XXXXXX")"
keychain=""
cleanup() {
  if [[ -n "$keychain" ]]; then
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
mkdir -p "$work/project" "$repo/dist"
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-version

packager=safari-web-extension-packager
if ! xcrun --find "$packager" >/dev/null 2>&1; then
  packager=safari-web-extension-converter
  xcrun --find "$packager" >/dev/null
fi
xcrun "$packager" "$repo/extension" \
  --ios-only --no-open --no-prompt --copy-resources --swift \
  --app-name "$app_name" --bundle-identifier "$IOS_APP_BUNDLE_ID" \
  --project-location "$work/project"

project="$(find "$work/project" -type d -name '*.xcodeproj' -print -quit)"
if [[ -z "$project" ]]; then
  echo "Safari packager did not generate an Xcode project." >&2
  exit 1
fi

if [[ "$signing" == "ad-hoc" ]]; then
  python3 scripts/prepare-ios-signing.py "$work" > "$work/profile-uuids"
  {
    read -r APP_PROFILE_UUID
    read -r EXTENSION_PROFILE_UUID
  } < "$work/profile-uuids"
  export APP_PROFILE_UUID EXTENSION_PROFILE_UUID

  keychain="$work/ci-signing.keychain-db"
  keychain_password="$(openssl rand -hex 24)"
  security create-keychain -p "$keychain_password" "$keychain"
  security set-keychain-settings -lut 21600 "$keychain"
  security unlock-keychain -p "$keychain_password" "$keychain"
  security import "$work/certificate.p12" -k "$keychain" -f pkcs12 \
    -P "$IOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security
  keychains=("$keychain")
  while read -r entry; do
    entry="${entry#\"}"
    entry="${entry%\"}"
    if [[ -n "$entry" ]]; then keychains+=("$entry"); fi
  done < <(security list-keychains -d user)
  security list-keychains -d user -s "${keychains[@]}"
  security set-key-partition-list -S apple-tool:,apple: -s \
    -k "$keychain_password" "$keychain" >/dev/null
  rm -f "$work/certificate.p12"
  unset IOS_CERTIFICATE_P12_BASE64 IOS_CERTIFICATE_PASSWORD IOS_APP_PROFILE_BASE64 IOS_EXTENSION_PROFILE_BASE64
fi

bash scripts/install-native-handler.sh "$work/project"
if [[ -f "$project/project.xcproj" ]]; then
  xcrun --sdk macosx swift scripts/configure-ios-project.swift "$project/project.xcproj"
else
  ruby scripts/configure-ios-project.rb "$project"
fi
xcodebuild -list -json -project "$project" > "$work/schemes.json"
scheme="$(python3 - "$work/schemes.json" "$app_name" <<'PY'
import json
import sys

with open(sys.argv[1]) as f:
    schemes = json.load(f)["project"]["schemes"]
for preferred in (sys.argv[2], f"{sys.argv[2]} (iOS)"):
    if preferred in schemes:
        print(preferred)
        break
else:
    if len(schemes) != 1:
        sys.exit("Cannot identify the iOS app scheme.")
    print(schemes[0])
PY
)"

archive="$work/Yattee.xcarchive"
archive_args=(archive -project "$project" -scheme "$scheme"
  -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive")
if [[ "$signing" == "unsigned" ]]; then
  archive_args+=(CODE_SIGNING_ALLOWED=NO)
fi
xcodebuild "${archive_args[@]}"

output="$repo/dist/yattee-cookie-export-${signing}.ipa"
if [[ "$signing" == "ad-hoc" ]]; then
  xcodebuild -exportArchive -archivePath "$archive" \
    -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export"
  ipas=("$work/export/"*.ipa)
  if [[ "${#ipas[@]}" -ne 1 || ! -f "${ipas[0]}" ]]; then
    echo "Xcode did not export exactly one signed IPA." >&2
    exit 1
  fi
  cp "${ipas[0]}" "$output"
else
  apps=("$archive/Products/Applications/"*.app)
  if [[ "${#apps[@]}" -ne 1 || ! -d "${apps[0]}" ]]; then
    echo "Xcode did not archive exactly one iOS app." >&2
    exit 1
  fi
  mkdir "$work/Payload"
  ditto "${apps[0]}" "$work/Payload/${apps[0]##*/}"
  ditto -c -k --keepParent "$work/Payload" "$output"
fi

python3 - "$output" "$signing" <<'PY'
import os
import plistlib
import sys
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as ipa:
    files = ipa.namelist()
    apps = [p for p in files if p.startswith("Payload/") and p.count("/") == 2 and p.endswith(".app/Info.plist")]
    extensions = [p for p in files if "/PlugIns/" in p and p.endswith(".appex/Info.plist")]
    if len(apps) != 1 or len(extensions) != 1:
        sys.exit("IPA must contain one app and one Safari extension.")
    for path in [apps[0], extensions[0]]:
        info = plistlib.loads(ipa.read(path))
        if any(info.get(key) != os.environ["EXTENSION_VERSION"] for key in ("CFBundleVersion", "CFBundleShortVersionString")):
            sys.exit(f"Bundle version mismatch in {path}")
        minimum = info.get("MinimumOSVersion")
        if minimum != "27.2.1":
            sys.exit(f"{path} declares MinimumOSVersion {minimum!r}, expected 27.2.1.")
    if plistlib.loads(ipa.read(extensions[0]))["NSExtension"]["NSExtensionPointIdentifier"] != "com.apple.Safari.web-extension":
        sys.exit("The embedded extension is not a Safari Web Extension.")
    if sys.argv[2] == "ad-hoc":
        for path in [apps[0], extensions[0]]:
            if path.replace("Info.plist", "embedded.mobileprovision") not in files:
                sys.exit("An Ad Hoc provisioning profile is missing from the IPA.")
PY
echo "Created ${output##*/}."
