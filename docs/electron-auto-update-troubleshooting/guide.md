# Fix Electron Auto-Update Errors: Squirrel.Mac, Gatekeeper & latest.yml

Diagnose common Electron auto-update and packaging errors across macOS, Windows, and Linux—including Squirrel.Mac code signature failures, Gatekeeper damaged prompts, 404 latest.yml feeds, and Ubuntu 24.04 AppImage FUSE2 errors.

Most Electron auto-update failures trace back to four mismatches: Squirrel.Mac rejecting unsigned macOS apps, macOS Gatekeeper quarantining a first-time un-notarized DMG, private GitHub repos or mismatched publish feeds returning 404 on latest.yml, or Linux AppImage builds missing libfuse2 on Ubuntu 24.04. Electron Release Kit (ERK) prevents most CI and manifest mismatches during erk collect and replaces Squirrel.Mac with Sparkle + EdDSA.

## Minimal release-kit.config.json verified by erk collect

ERK validates artifacts.baseName, target outputs, latest\*.yml update sources, and appcast signatures before publishing so broken update feeds never reach users.

```json
{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "linux-x64"],
  "artifacts": { "baseName": "my-electron-app" },
  "releaseNotes": { "strict": true }
}
```

## Common Electron update & build errors and verified fixes

| Error message / Symptom                                          | Root cause                                                                                      | Verified fix                                                                                          |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Could not get code signature for running application             | Squirrel.Mac (electron-updater) requires an Apple Developer ID signature on macOS               | Use ERK with Sparkle + EdDSA so ad-hoc signed builds (identity: "-") update natively                  |
| "App" is damaged and can't be opened / cannot verify developer   | First manual install of an un-notarized macOS DMG carries com.apple.quarantine                  | Right-click -> Open once (or xattr -cr /Applications/App.app); later Sparkle updates skip this prompt |
| Cannot find latest.yml / HttpError: 404                          | Private GitHub repo, missing publish.provider: github, or incomplete CI upload                  | Publish from a public repo and ensure publish[0].provider is github matching package.json             |
| dlopen(): error loading libfuse.so.2 (Ubuntu 24.04)              | Default AppImage type-2 runtime requires FUSE2, absent on Ubuntu 24.04+                         | Set toolsets.appimage: "1.0.3" in electron-builder 26 config                                          |
| skipped macOS application code signing ... 0 valid identities    | Self-signed or untrusted certificate in Keychain, or PR build missing CSC_FOR_PULL_REQUEST=true | Run builds through erk build (sets CSC_FOR_PULL_REQUEST=true) or trust cert in System.keychain        |
| App stays open and never restarts after Sparkle downloads update | A before-quit listener calls event.preventDefault() unconditionally (common in tray apps)       | Set an updating flag inside sparkle.on('will-install', ...) and allow quit to proceed                 |

## Verify keys, quarantine state, and live update feeds

Run these commands to confirm your Sparkle key setup, inspect how users clear quarantine on a first un-notarized macOS install, and verify that GitHub Releases contains every expected manifest and archive.

```bash
# 1. Verify EdDSA keys & Info.plist settings
npx erk keys check

# 2. Strip quarantine once on un-notarized first-launch macOS DMG installs (user side)
xattr -cr /Applications/YourApp.app

# 3. Inspect published GitHub Release assets and update manifests
gh release view v1.0.1 --repo owner/repo --json assets --jq '.assets[].name'
```

## Auto-update debugging checklist

- Confirm the repository is public and unauthenticated curl gets HTTP 200 on appcast-arm64.xml and latest.yml.
- Check resources/app-update.yml inside win-unpacked / linux-unpacked and SUFeedURL + SUPublicEDKey inside macOS Info.plist.
- Ensure SPARKLE_PUBLIC_ED_KEY is stored in GitHub Variables (not Secrets) and SPARKLE_PRIVATE_KEY is in Secrets.
- Verify macOS CFBundleVersion increases on every release so Sparkle detects sparkle:version > installed version.

## Why does electron-updater fail with Could not get code signature for running application?

electron-updater invokes Squirrel.Mac on macOS, which refuses to update unsigned or ad-hoc signed apps without a paid Apple Developer certificate. ERK replaces Squirrel.Mac with Sparkle and EdDSA signatures so ad-hoc signed apps update reliably.

## Why does macOS say the app is damaged on first launch, and do updates trigger it again?

Without Apple notarization, browsers attach com.apple.quarantine to the first downloaded DMG. After users open it once via Right-click -> Open or xattr -cr, subsequent in-app updates verified by Sparkle + EdDSA replace the bundle directly without re-triggering Gatekeeper.

## Why does Ubuntu 24.04 fail to launch a Linux AppImage?

Ubuntu 24.04 removed libfuse2 by default. Setting toolsets: { appimage: "1.0.3" } in your electron-builder 26 configuration switches to the static AppImage runtime that runs without installing libfuse2.

## Why did Windows ARM64 download the x64 installer instead of arm64?

Both Windows installers share latest.yml. Upgrade electron-updater to 6.6.4 or later in your app dependencies so ARM64 devices resolve the arm64 entry correctly.

- [FAQ & Debugging](https://pzrvm.github.io/electron-release-kit/faq/)
- [Quickstart](https://pzrvm.github.io/electron-release-kit/quickstart/)
- [How to add in-app updates to Electron on macOS, Windows and Linux](https://pzrvm.github.io/electron-release-kit/electron-auto-update/)
- [Connect Sparkle to the Electron main process](https://pzrvm.github.io/electron-release-kit/electron-sparkle/)

## Related guide

[Can Electron update on macOS without an Apple Developer certificate?](https://pzrvm.github.io/electron-release-kit/macos-auto-update-without-certificate/)

[HTML](https://pzrvm.github.io/electron-release-kit/electron-auto-update-troubleshooting/)
