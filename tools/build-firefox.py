#!/usr/bin/env python3
"""Packages Calm Feed for Firefox (desktop and Android) as dist/calm-feed-firefox.zip.

Chrome and Firefox read the same files; only the manifest differs:
  - Firefox loads background scripts as a page (no importScripts, no service worker),
  - it needs an add-on id, and "gecko_android" to run on Android,
  - it uses options_ui instead of options_page.

To install on Android the zip must be signed by Mozilla (free, and it stays private, "unlisted"):
see docs/MOBILE.md.
"""
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "dist", "calm-feed-firefox.zip")
FILES = ["background.js", "core", "sites", "ui", "icons"]
ADDON_ID = os.environ.get("CALM_ADDON_ID", "calm-feed@calm-feed.local")


def manifest():
    with open(os.path.join(ROOT, "manifest.json")) as f:
        m = json.load(f)
    m["background"] = {"scripts": ["core/defaults.js", "core/matcher.js", "core/service.js", "core/prompt.js", "core/own_api.js", "core/cloud.js", "background.js"]}
    m["options_ui"] = {"page": m.pop("options_page"), "open_in_tab": True}
    m["browser_specific_settings"] = {
        "gecko": {"id": ADDON_ID, "strict_min_version": "128.0", "data_collection_permissions": {"required": ["none"]}},
        "gecko_android": {"strict_min_version": "128.0"},
    }
    return m


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest(), indent=2, ensure_ascii=False))
        for item in FILES:
            path = os.path.join(ROOT, item)
            if os.path.isfile(path):
                z.write(path, item)
                continue
            for base, _, names in os.walk(path):
                for n in sorted(names):
                    full = os.path.join(base, n)
                    z.write(full, os.path.relpath(full, ROOT))
    print(OUT)


if __name__ == "__main__":
    main()
