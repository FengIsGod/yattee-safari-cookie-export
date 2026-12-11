import base64
import datetime
import os
from pathlib import Path
import plistlib
import subprocess
import sys


def decode_secret(name, destination):
    try:
        secret = os.environ[name]
        if not secret.strip():
            raise ValueError()
        payload = base64.b64decode("".join(secret.split()), validate=True)
    except (KeyError, ValueError):
        sys.exit(f"{name} is missing or is not valid base64.")
    destination.write_bytes(payload)


def provisioning_profile(work, name, bundle_id, team):
    file = work / f"{name}.mobileprovision"
    decode_secret(f"IOS_{name.upper()}_PROFILE_BASE64", file)
    decoded = subprocess.run(
        ["security", "cms", "-D", "-i", str(file)], check=True, capture_output=True
    )
    profile = plistlib.loads(decoded.stdout)
    entitlements = profile["Entitlements"]
    expected = [f"{prefix}.{bundle_id}" for prefix in profile["ApplicationIdentifierPrefix"]]
    if team not in profile["TeamIdentifier"] or entitlements.get("application-identifier") not in expected:
        sys.exit(f"The {name} profile does not match the bundle ID and team.")
    if profile["ExpirationDate"] <= datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None):
        sys.exit(f"The {name} profile has expired.")
    if not profile.get("ProvisionedDevices") or entitlements.get("get-task-allow") is not False:
        sys.exit(f"The {name} profile must be an iOS Ad Hoc distribution profile.")
    profiles_dir = Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles"
    profiles_dir.mkdir(parents=True, exist_ok=True)
    (profiles_dir / (profile["UUID"] + ".mobileprovision")).write_bytes(file.read_bytes())
    return profile


work_dir = Path(sys.argv[1])
team_id = os.environ["IOS_TEAM_ID"]
app_id = os.environ["IOS_APP_BUNDLE_ID"]
extension_id = os.environ["IOS_EXTENSION_BUNDLE_ID"]
decode_secret("IOS_CERTIFICATE_P12_BASE64", work_dir / "certificate.p12")
app = provisioning_profile(work_dir, "app", app_id, team_id)
extension = provisioning_profile(work_dir, "extension", extension_id, team_id)
if not set(app["ProvisionedDevices"]).intersection(extension["ProvisionedDevices"]):
    sys.exit("The app and extension profiles have no registered device in common.")

with (work_dir / "ExportOptions.plist").open("wb") as file:
    plistlib.dump({
        "destination": "export",
        "method": "release-testing",
        "signingStyle": "manual",
        "signingCertificate": "Apple Distribution",
        "teamID": team_id,
        "provisioningProfiles": {
            app_id: app["UUID"],
            extension_id: extension["UUID"],
        },
    }, file)
print(app["UUID"])
print(extension["UUID"])
