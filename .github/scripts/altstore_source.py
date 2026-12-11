"""Writes an AltStore source (source.json) for a freshly built Hecate .ipa.

Usage: altstore_source.py IPA REPO TAG ASSET_NAME ICON_SHA OUT
  IPA         path to the built .ipa
  REPO        owner/name of the GitHub repository
  TAG         release that holds the feed and the .ipa (e.g. "altstore")
  ASSET_NAME  file name the .ipa is uploaded as
  ICON_SHA    commit whose app icon AltStore shows
  OUT         where to write source.json

The app's permissions are copied from its Info.plist: AltStore refuses an app whose declared
permissions do not match the ones inside the .ipa.
"""
import datetime
import json
import os
import plistlib
import sys
import zipfile

PRIVACY_PREFIX = "NS"
PRIVACY_SUFFIX = "UsageDescription"


def read_info_plist(ipa_path):
    with zipfile.ZipFile(ipa_path) as ipa:
        name = next(n for n in ipa.namelist()
                    if n.startswith("Payload/") and n.endswith(".app/Info.plist") and n.count("/") == 2)
        return plistlib.loads(ipa.read(name))


def main():
    ipa_path, repo, tag, asset_name, icon_sha, out_path = sys.argv[1:7]
    info = read_info_plist(ipa_path)
    owner = repo.split("/")[0]
    base = f"https://github.com/{repo}/releases/download/{tag}"
    privacy = {key: value for key, value in info.items()
               if key.startswith(PRIVACY_PREFIX) and key.endswith(PRIVACY_SUFFIX)}
    version = info["CFBundleShortVersionString"]
    build = info["CFBundleVersion"]
    source = {
        "name": "Hecate",
        "identifier": f"com.github.{owner.lower()}.hecate",
        "sourceURL": f"{base}/source.json",
        "apps": [{
            "name": info.get("CFBundleDisplayName", "Hecate"),
            "bundleIdentifier": info["CFBundleIdentifier"],
            "developerName": owner,
            "subtitle": "Claude on your Ray-Ban Meta glasses",
            "localizedDescription": "Hecate turns Ray-Ban Meta glasses and the iPhone into Claude's eyes and ears.",
            "iconURL": f"https://raw.githubusercontent.com/{repo}/{icon_sha}/ios/RayBanClaude/Assets.xcassets/AppIcon.appiconset/AppIcon.png",
            "tintColor": "22D3EE",
            "versions": [{
                "version": version,
                "buildVersion": build,
                "date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "localizedDescription": f"Build {build}",
                "downloadURL": f"{base}/{asset_name}",
                "size": os.path.getsize(ipa_path),
                "minOSVersion": info.get("MinimumOSVersion", "17.2"),
            }],
            "appPermissions": {"entitlements": [], "privacy": privacy},
        }],
        "news": [],
    }
    with open(out_path, "w") as out:
        json.dump(source, out, indent=2)
    print(f"{version} ({build}) → {base}/{asset_name}")


if __name__ == "__main__":
    main()
